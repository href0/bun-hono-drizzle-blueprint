import { afterEach, describe, expect, it } from 'bun:test';
import { connect } from 'node:net';

/**
 * The real server (`src/index.ts`) stopped with a real signal while a login is running (D85). The
 * login needs the database after the signal: a pool closed too early turns its 401 into a 500.
 */

const BODY = JSON.stringify({ email: 'nobody@example.com', password: 'wrong password 123' });

const running: Bun.Subprocess[] = [];

afterEach(async () => {
  for (const child of running.splice(0)) {
    child.kill('SIGKILL');
    await child.exited;
  }
});

const freePort = async (): Promise<number> => {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port ?? 0;
  await probe.stop(true);
  return port;
};

const startServer = async (timeoutSeconds: number) => {
  const port = await freePort();
  const child = Bun.spawn(['bun', 'src/index.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      LOG_LEVEL: 'info',
      SHUTDOWN_TIMEOUT_SECONDS: String(timeoutSeconds),
    },
    stdout: 'pipe',
    stderr: 'inherit',
  });
  running.push(child);
  const log = new Response(child.stdout).text();
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const ready = await fetch(`http://127.0.0.1:${String(port)}/api/health/readiness`).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) return { child, port, log };
    await Bun.sleep(100);
  }
  throw new Error(`the server did not become ready: ${await log}`);
};

/** A login whose body is held back until `finish()`, so the request is running until then. */
const openLogin = async (port: number) => {
  const socket = connect(port, '127.0.0.1');
  let answer = '';
  socket.on('data', (data) => {
    answer += data.toString();
  });
  const closed = new Promise<string>((resolve) => {
    socket.on('error', () => undefined);
    socket.on('close', () => {
      resolve(answer);
    });
  });
  socket.write(
    [
      'POST /api/v1/auth/login HTTP/1.1',
      `Host: 127.0.0.1:${String(port)}`,
      `Origin: http://127.0.0.1:${String(port)}`,
      'Content-Type: application/json',
      `Content-Length: ${String(BODY.length)}`,
      '',
      BODY.slice(0, 10),
    ].join('\r\n'),
  );
  await Bun.sleep(200); // the server has the headers: the request counts as running
  return { closed, finish: () => socket.write(BODY.slice(10)) };
};

describe('SIGTERM while a request runs', () => {
  it('the request still gets its answer from the database, then the process exits', async () => {
    const { child, port, log } = await startServer(5);
    const login = await openLogin(port);

    child.kill('SIGTERM');
    await Bun.sleep(300);
    expect(child.exitCode).toBeNull();
    login.finish();

    const answer = await login.closed;
    expect(answer).toStartWith('HTTP/1.1 401');
    expect(answer.toLowerCase()).toContain('connection: close');
    expect(await child.exited).toBe(0);
    expect(await log).toContain('closed cleanly');
  });

  it('a request over the limit is cut and the process still exits', async () => {
    const { child, port, log } = await startServer(1);
    const login = await openLogin(port);

    const before = performance.now();
    child.kill('SIGTERM');

    expect(await child.exited).toBe(0);
    expect(performance.now() - before).toBeLessThan(4000);
    expect(await login.closed).toBe('');
    expect(await log).toContain('requests still running');
  });
});
