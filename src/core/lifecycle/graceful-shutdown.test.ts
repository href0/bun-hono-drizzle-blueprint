import { afterEach, describe, expect, it } from 'bun:test';
import { connect, type Socket } from 'node:net';
import { createGracefulShutdown } from './graceful-shutdown';

/** Real servers and sockets: what `server.stop()` does to a connection is Bun's, not ours. */

const servers: Bun.Server<undefined>[] = [];
const sockets: Socket[] = [];

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const server of servers.splice(0)) void server.stop(true);
});

interface Gate {
  promise: Promise<void>;
  open: () => void;
}

const gate = (): Gate => {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
};

const start = (options: { timeoutMs: number; closeResources?: () => Promise<unknown> }) => {
  const events: string[] = [];
  const started = gate();
  const release = gate();
  const shutdown = createGracefulShutdown({
    timeoutMs: options.timeoutMs,
    closeResources: () => {
      events.push('resources closed');
      return options.closeResources?.() ?? Promise.resolve();
    },
    exit: (code) => events.push(`exit ${String(code)}`),
  });
  const server = Bun.serve({
    port: 0,
    fetch: shutdown.wrap(async (request: Request) => {
      if (new URL(request.url).pathname === '/slow') {
        started.open();
        await release.promise;
        events.push('request finished');
      }
      return new Response('ok');
    }),
  });
  servers.push(server);
  return { events, started, release, shutdown, server };
};

/** A kept-alive connection that has answered one request; `ask` sends another one. */
const keepAlive = async (port: number) => {
  const socket = connect(port, '127.0.0.1');
  sockets.push(socket);
  const closed = new Promise<void>((resolve) => {
    socket.once('close', () => {
      resolve();
    });
  });
  const ask = (path = '/'): Promise<string> =>
    new Promise((resolve, reject) => {
      socket.once('data', (data) => {
        resolve(data.toString().toLowerCase());
      });
      socket.once('error', reject);
      socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\n\r\n`);
    });
  const first = await ask();
  return { first, ask, closed };
};

describe('createGracefulShutdown', () => {
  it('lets a running request finish, refuses new connections, then closes the resources', async () => {
    const { events, started, release, shutdown, server } = start({ timeoutMs: 5000 });
    const slow = fetch(new URL('/slow', server.url));
    await started.promise;

    const done = shutdown.onSignal(server, 'SIGTERM');
    const refused = await fetch(server.url, { keepalive: false }).then(
      () => 'answered',
      () => 'refused',
    );
    expect(refused).toBe('refused');
    expect(events).toEqual([]);

    release.open();
    expect((await slow).status).toBe(200);
    await done;
    expect(events).toEqual(['request finished', 'resources closed', 'exit 0']);
  });

  it('is not delayed by an idle kept-alive connection', async () => {
    const { events, shutdown, server } = start({ timeoutMs: 5000 });
    await keepAlive(server.port ?? 0);

    const before = performance.now();
    await shutdown.onSignal(server, 'SIGTERM');

    expect(performance.now() - before).toBeLessThan(1000);
    expect(events).toEqual(['resources closed', 'exit 0']);
  });

  it('closes an idle kept-alive connection at once, a busy one after its answer', async () => {
    const { events, started, release, shutdown, server } = start({ timeoutMs: 5000 });
    const idle = await keepAlive(server.port ?? 0);
    const busy = await keepAlive(server.port ?? 0);
    expect(busy.first).not.toContain('connection: close');
    const answer = busy.ask('/slow');
    await started.promise;

    const done = shutdown.onSignal(server, 'SIGTERM');
    await idle.closed;
    expect(events).toEqual([]);

    release.open();
    expect(await answer).toStartWith('http/1.1 200');
    expect((await answer).split('connection: close')).toHaveLength(2);
    await Promise.all([busy.closed, done]);
    expect(events).toEqual(['request finished', 'resources closed', 'exit 0']);
  });

  it('adds Connection: close itself to every answer after the signal, not before', async () => {
    const shutdown = createGracefulShutdown({
      timeoutMs: 1000,
      closeResources: () => Promise.resolve(),
      exit: () => undefined,
    });
    const handler = shutdown.wrap(() => new Response('ok', { status: 201 }));
    expect((await handler()).headers.get('Connection')).toBeNull();

    await shutdown.onSignal({ stop: () => Promise.resolve() }, 'SIGTERM');

    const during = await handler();
    expect(during.headers.get('Connection')).toBe('close');
    expect([during.status, await during.text()]).toEqual([201, 'ok']);
  });

  it('stops waiting at the time limit', async () => {
    const { events, started, release, shutdown, server } = start({ timeoutMs: 50 });
    const slow = fetch(new URL('/slow', server.url));
    await started.promise;

    await shutdown.onSignal(server, 'SIGTERM');

    expect(events).toEqual(['resources closed', 'exit 0']);
    release.open();
    await slow;
  });

  it('stops waiting at a second signal, and still closes the resources once', async () => {
    const { events, started, release, shutdown, server } = start({ timeoutMs: 60_000 });
    const slow = fetch(new URL('/slow', server.url));
    await started.promise;

    const done = shutdown.onSignal(server, 'SIGINT');
    await shutdown.onSignal(server, 'SIGINT');
    await done;

    expect(events).toEqual(['resources closed', 'exit 0']);
    release.open();
    await slow;
  });

  it('exits even when closing the resources fails', async () => {
    const { events, shutdown, server } = start({
      timeoutMs: 1000,
      closeResources: () => Promise.reject(new Error('already closed')),
    });

    await shutdown.onSignal(server, 'SIGTERM');

    expect(events).toEqual(['resources closed', 'exit 0']);
  });
});
