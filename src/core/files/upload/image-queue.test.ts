import { describe, expect, it } from 'bun:test';
import { ImageQueue } from './image-queue';

const outcomeOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => 'done',
    (error: unknown) => (error as { errorCode?: string }).errorCode ?? (error as Error).message,
  );

/** Work in `queue` that ends when told to, and what has started so far. */
const workbench = (
  queue: ImageQueue,
): {
  started: string[];
  add: (name: string, signal?: AbortSignal) => Promise<unknown>;
  end: (name: string, failure?: Error) => Promise<void>;
} => {
  const started: string[] = [];
  const gates = new Map<string, PromiseWithResolvers<undefined>>();
  return {
    started,
    add: (name, signal) => {
      const gate = Promise.withResolvers<undefined>();
      gates.set(name, gate);
      return queue.run(() => {
        started.push(name);
        return gate.promise;
      }, signal);
    },
    end: async (name, failure) => {
      if (failure) gates.get(name)?.reject(failure);
      else gates.get(name)?.resolve(undefined);
      await Bun.sleep(1);
    },
  };
};

describe('ImageQueue', () => {
  it('works on two at once, and on the others in the order they came', async () => {
    const { started, add, end } = workbench(new ImageQueue());
    const all = ['a', 'b', 'c', 'd'].map((name) => outcomeOf(add(name)));
    await Bun.sleep(1);
    expect(started).toEqual(['a', 'b']);

    await end('b');
    expect(started).toEqual(['a', 'b', 'c']);
    // Work that fails frees its place like any other.
    await end('a', new Error('broken'));
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    await end('c');
    await end('d');
    expect(await Promise.all(all)).toEqual(['broken', 'done', 'done', 'done']);
  });

  it('after a quiet moment it takes two again, not more', async () => {
    const { started, add, end } = workbench(new ImageQueue());
    const first = [add('a'), add('b')];
    await end('a');
    await end('b');
    await Promise.all(first);

    const second = ['c', 'd', 'e'].map((name) => add(name));
    await Bun.sleep(1);
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    for (const name of ['c', 'd', 'e']) await end(name);
    await Promise.all(second);
  });

  it('refuses who comes while twenty wait, and says when to come back', async () => {
    const { started, add, end } = workbench(new ImageQueue());
    const names = Array.from({ length: 22 }, (_, index) => String(index));
    const all = names.map((name) => add(name));
    const refused: unknown = await add('late').catch((error: unknown) => error);
    expect(refused).toMatchObject({
      statusCode: 503,
      errorCode: 'ERR_FILE_IMAGES_BUSY',
      retryAfterSeconds: 5,
    });

    for (const name of names) await end(name);
    await Promise.all(all);
    expect(started).toEqual(names);
  });

  it('who leaves gives up the place, and its work never runs', async () => {
    const { started, add, end } = workbench(new ImageQueue());
    const client = new AbortController();
    const running = [add('a'), add('b')];
    const leaving = outcomeOf(add('left', client.signal));
    const next = add('c');
    client.abort();
    expect(await leaving).toBe('ERR_FILE_UPLOAD_INCOMPLETE');
    expect(await outcomeOf(add('left before', client.signal))).toBe('ERR_FILE_UPLOAD_INCOMPLETE');

    await end('a');
    expect(started).toEqual(['a', 'b', 'c']);
    await end('b');
    await end('c');
    await Promise.all([...running, next]);
  });

  it('leaving after the work has started takes no place from the others', async () => {
    const { started, add, end } = workbench(new ImageQueue());
    const client = new AbortController();
    const all = [add('a'), add('b'), add('c', client.signal), add('d')].map(outcomeOf);
    await end('a');
    expect(started).toEqual(['a', 'b', 'c']);
    client.abort();
    for (const name of ['b', 'c', 'd']) await end(name);
    expect(await Promise.all(all)).toEqual(['done', 'done', 'done', 'done']);
    expect(started).toEqual(['a', 'b', 'c', 'd']);
  });
});
