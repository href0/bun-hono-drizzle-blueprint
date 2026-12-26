import { describe, expect, it, spyOn } from 'bun:test';
import { sql } from 'drizzle-orm';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { getRequestContext, runWithRequestContext } from '../core/context/request-context';
import { InternalServerError } from '../core/errors';
import { logger } from '../core/logger';
import {
  afterCommit,
  defaultTxHost,
  runInFakeTransaction,
  TransactionHost,
  transactionStorage,
} from './transaction-host';
import { db } from './connection';
import { createSqlRecorder } from '../../test/helpers/sql-recorder';

describe('TransactionHost (Unit)', () => {
  it('should return base db instance outside of transaction context', () => {
    const host = new TransactionHost();
    expect(host.tx).toBe(db);
    expect(defaultTxHost.tx).toBe(db);
  });

  it('should return context transaction client when executed inside transactionStorage', () => {
    const mockTx = { isMockTransaction: true } as any;

    transactionStorage.run(mockTx, () => {
      const host = new TransactionHost();
      expect(host.tx).toBe(mockTx);
    });

    expect(defaultTxHost.tx).toBe(db);
  });

  it('should use the injected root connection outside a transaction', () => {
    const recorder = createSqlRecorder();

    expect(recorder.txHost.tx).toBe(recorder.db);
  });

  it('run should commit on success and expose the transaction through tx', async () => {
    const recorder = createSqlRecorder();

    const seen = await recorder.txHost.run(() => Promise.resolve(recorder.txHost.tx));

    expect(seen).not.toBe(recorder.db);
    expect(recorder.statements.map((statement) => statement.sql)).toEqual(['BEGIN', 'COMMIT']);
    expect(recorder.txHost.tx).toBe(recorder.db);
  });

  it('run should roll back and rethrow when the callback fails', async () => {
    const recorder = createSqlRecorder();
    const failure = new Error('boom');

    const run = recorder.txHost.run(() => Promise.reject(failure));

    await expect(run).rejects.toBe(failure);
    await run.catch(() => undefined);
    expect(recorder.statements.map((statement) => statement.sql)).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it('run should join the active transaction instead of opening a nested one', async () => {
    const recorder = createSqlRecorder();

    await recorder.txHost.run(() => recorder.txHost.run(() => Promise.resolve()));

    expect(recorder.statements.map((statement) => statement.sql)).toEqual(['BEGIN', 'COMMIT']);
  });

  it('should nest independently with the request context across async boundaries', async () => {
    const mockTx = { isMockTransaction: true } as any;

    await runWithRequestContext(
      { requestId: 'req-tx', locale: 'id', clientIp: '127.0.0.1', actor: 'system' },
      () =>
        transactionStorage.run(mockTx, async () => {
          await new Promise((resolve) => setTimeout(resolve, 1));
          expect(defaultTxHost.tx).toBe(mockTx);
          expect(getRequestContext()?.requestId).toBe('req-tx');
        }),
    );
  });
});

describe('afterCommit (D63, R88)', () => {
  /** The statements so far, plus `AFTER` where queued work ran. */
  const trace = (recorder: ReturnType<typeof createSqlRecorder>, log: string[]) => () => {
    log.push(...recorder.statements.splice(0).map((statement) => statement.sql), 'AFTER');
    return Promise.resolve();
  };

  it('runs at once outside a transaction', async () => {
    const log: string[] = [];
    await afterCommit(() => {
      log.push('ran');
      return Promise.resolve();
    });
    expect(log).toEqual(['ran']);
  });

  it('runs after the outermost commit — also work queued by a joined, nested run', async () => {
    const recorder = createSqlRecorder();
    const log: string[] = [];

    const result = await recorder.txHost.run(async () => {
      await afterCommit(trace(recorder, log));
      await recorder.txHost.run(() => afterCommit(trace(recorder, log)));
      expect(log).toEqual([]);
      return 'done';
    });

    expect(result).toBe('done');
    expect(log).toEqual(['BEGIN', 'COMMIT', 'AFTER', 'AFTER']);
  });

  it('never runs after a rollback', async () => {
    const recorder = createSqlRecorder();
    const log: string[] = [];

    const failure = await recorder.txHost
      .run(async () => {
        await afterCommit(trace(recorder, log));
        throw new Error('refused');
      })
      .catch((error: unknown) => error);

    expect(failure).toEqual(new Error('refused'));
    expect(log).toEqual([]);
    await recorder.txHost.run(() => Promise.resolve());
    expect(log).toEqual([]);
  });

  it('logs work that fails after the commit instead of failing the committed change', async () => {
    const recorder = createSqlRecorder();
    const log: string[] = [];

    await recorder.txHost.run(async () => {
      await afterCommit(() => Promise.reject(new Error('cache down')));
      await afterCommit(trace(recorder, log));
    });

    expect(log).toEqual(['BEGIN', 'COMMIT', 'AFTER']);
  });

  it('runInFakeTransaction: the stand-in commits when fn succeeds, drops the work when it throws', async () => {
    const log: string[] = [];
    const queue = () =>
      afterCommit(() => {
        log.push('ran');
        return Promise.resolve();
      });

    expect(
      await runInFakeTransaction({}, async () => {
        await queue();
        expect(log).toEqual([]);
        return 1;
      }),
    ).toBe(1);
    expect(log).toEqual(['ran']);

    const fake = {};
    const failure = await runInFakeTransaction(fake, async () => {
      await queue();
      throw new Error('refused');
    }).catch((error: unknown) => error);
    expect(failure).toEqual(new Error('refused'));
    expect(log).toEqual(['ran']);
    await runInFakeTransaction(fake, queue); // the same stand-in again: only its own work runs
    expect(log).toEqual(['ran', 'ran']);
  });

  it('runInFakeTransaction: calls at once with one stand-in keep their work apart', async () => {
    const fake = { name: 'stand-in' };
    const log: string[] = [];
    const call = (name: string, pause: number, fails: boolean) =>
      runInFakeTransaction(fake, async () => {
        expect((transactionStorage.getStore() as unknown as typeof fake).name).toBe('stand-in');
        await afterCommit(() => Promise.resolve(void log.push(name)));
        await Bun.sleep(pause);
        if (fails) throw new Error('refused');
      }).catch(() => undefined);
    await Promise.all([call('fails first', 1, true), call('good', 5, false)]);
    await Promise.all([call('also good', 1, false), call('fails later', 5, true)]);

    expect(log).toEqual(['good', 'also good']);
  });
});

describe('TransactionHost.runNested (D122)', () => {
  const sqls = (recorder: ReturnType<typeof createSqlRecorder>) =>
    recorder.statements.map((statement) => statement.sql);
  const failing = (host: TransactionHost, message = 'refused') =>
    host
      .runNested(() => Promise.reject(new Error(message)))
      .catch((error: unknown) => (error as Error).message);

  it('is a transaction of its own where none is active', async () => {
    const recorder = createSqlRecorder();
    expect(await recorder.txHost.runNested(() => Promise.resolve('done'))).toBe('done');
    expect(sqls(recorder)).toEqual(['BEGIN', 'COMMIT']);
  });

  it('is a savepoint inside one: a throw undoes only its own work, and the rest is committed', async () => {
    const recorder = createSqlRecorder();
    const outcome = await recorder.txHost.run(async () => {
      const outer = recorder.txHost.tx;
      const failure = await failing(recorder.txHost);
      expect(recorder.txHost.tx).toBe(outer);
      const inner = await recorder.txHost.runNested(() => Promise.resolve(recorder.txHost.tx));
      expect(inner).not.toBe(outer);
      return failure;
    });
    expect(outcome).toBe('refused');
    expect(sqls(recorder)).toEqual([
      'BEGIN',
      'SAVEPOINT',
      'ROLLBACK TO SAVEPOINT',
      'SAVEPOINT',
      'RELEASE',
      'COMMIT',
    ]);
  });

  it('work queued with afterCommit waits for the outermost commit, and is dropped by a throw', async () => {
    const recorder = createSqlRecorder();
    const log: string[] = [];
    const queue = (name: string) =>
      afterCommit(() => {
        log.push(`${name} after ${String(sqls(recorder).at(-1))}`);
        return Promise.resolve();
      });

    await recorder.txHost.run(async () => {
      await queue('outer');
      await recorder.txHost.runNested(async () => {
        await queue('kept');
        await recorder.txHost.runNested(() => queue('deeper'));
      });
      await recorder.txHost
        .runNested(async () => {
          await queue('dropped');
          throw new Error('refused');
        })
        .catch(() => undefined);
      expect(log).toEqual([]);
    });
    expect(log).toEqual(['outer after COMMIT', 'kept after COMMIT', 'deeper after COMMIT']);
  });

  it('refuses to run side by side in one transaction, and works again afterwards', async () => {
    const recorder = createSqlRecorder();
    await recorder.txHost.run(async () => {
      const results = await Promise.allSettled([
        recorder.txHost.runNested(() => Promise.resolve('first')),
        recorder.txHost.runNested(() => Promise.resolve('second')),
      ]);
      expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
      expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(InternalServerError);

      await failing(recorder.txHost);
      expect(await recorder.txHost.runNested(() => Promise.resolve('third'))).toBe('third');
    });
  });

  it('refuses a single write next to it, whichever starts first, and takes one before or after', async () => {
    const recorder = createSqlRecorder();
    const single = () => recorder.txHost.join(() => Bun.sleep(1));
    const nested = () => recorder.txHost.runNested(() => Bun.sleep(1));
    await recorder.txHost.run(async () => {
      for (const works of [
        [single, nested],
        [nested, single],
      ]) {
        const [first, second] = await Promise.allSettled(works.map((work) => work()));
        expect(first.status).toBe('fulfilled');
        expect((second as PromiseRejectedResult).reason).toBeInstanceOf(InternalServerError);
      }
      const slow = recorder.txHost.join(() => Bun.sleep(5));
      await single(); // one of the two is over, the other still runs
      await expect(nested()).rejects.toBeInstanceOf(InternalServerError);
      await slow;
      await Promise.all([single(), single()]);
      await recorder.txHost.runNested(() => Promise.all([single(), single()]));
      await single();
    });
    expect(sqls(recorder).at(-1)).toBe('COMMIT');
  });

  describe('work that ends the transaction while a savepoint is open', () => {
    const refused = new Error('the work next to it failed');

    it('the savepoint ends before ROLLBACK, and its queued work is dropped', async () => {
      const recorder = createSqlRecorder();
      const log: string[] = [];
      const failure = await recorder.txHost
        .run(() =>
          Promise.all([
            recorder.txHost.runNested(async () => {
              await Bun.sleep(1);
              await afterCommit(() => Promise.resolve(void log.push('ran')));
            }),
            Promise.reject(refused),
          ]),
        )
        .catch((error: unknown) => error);

      expect(failure).toBe(refused);
      expect(sqls(recorder)).toEqual(['BEGIN', 'SAVEPOINT', 'RELEASE', 'ROLLBACK']);
      expect(log).toEqual([]);
    });

    it('the savepoint ends before COMMIT when the caller goes on, and its queued work runs', async () => {
      const recorder = createSqlRecorder();
      const log: string[] = [];
      await recorder.txHost.run(async () => {
        await Promise.all([
          recorder.txHost.runNested(async () => {
            await Bun.sleep(1);
            await afterCommit(() => Promise.resolve(void log.push('ran')));
          }),
          Promise.reject(refused),
        ]).catch(() => undefined);
      });

      expect(sqls(recorder)).toEqual(['BEGIN', 'SAVEPOINT', 'RELEASE', 'COMMIT']);
      expect(log).toEqual(['ran']);
    });

    it('a savepoint in a savepoint ends before the one around it is undone', async () => {
      const recorder = createSqlRecorder();
      await recorder.txHost.run(async () => {
        await recorder.txHost
          .runNested(() =>
            Promise.all([recorder.txHost.runNested(() => Bun.sleep(1)), Promise.reject(refused)]),
          )
          .catch(() => undefined);
      });

      expect(sqls(recorder)).toEqual([
        'BEGIN',
        'SAVEPOINT',
        'SAVEPOINT',
        'RELEASE',
        'ROLLBACK TO SAVEPOINT',
        'COMMIT',
      ]);
    });

    it('another try is refused once the transaction is ending', async () => {
      const recorder = createSqlRecorder();
      let secondTry: unknown;
      await recorder.txHost
        .run(() =>
          Promise.all([
            failing(recorder.txHost).then(async () => {
              secondTry = await recorder.txHost
                .runNested(() => Promise.resolve('stored'))
                .catch((error: unknown) => error);
            }),
            Promise.reject(refused),
          ]),
        )
        .catch(() => undefined);
      await Bun.sleep(1);

      expect(secondTry).toBeInstanceOf(InternalServerError);
      expect(sqls(recorder)).toEqual(['BEGIN', 'SAVEPOINT', 'ROLLBACK TO SAVEPOINT', 'ROLLBACK']);
    });
  });

  it('separate transactions do not get in each other’s way', async () => {
    const recorder = createSqlRecorder();
    const work = () => recorder.txHost.run(() => recorder.txHost.runNested(() => Bun.sleep(1)));
    await Promise.all([work(), work()]);
    expect(sqls(recorder).filter((sql) => sql === 'COMMIT')).toHaveLength(2);
  });
});

describe('TransactionHost.run: work still running when the transaction ends (D125)', () => {
  const refused = new Error('the work next to it failed');
  const write = (recorder: ReturnType<typeof createSqlRecorder>, name: string) =>
    recorder.txHost.tx.execute(sql.raw(name));
  const sqls = (recorder: ReturnType<typeof createSqlRecorder>) =>
    recorder.statements.map((statement) => statement.sql);

  it('COMMIT waits for everything that joined, also for what joins while it waits', async () => {
    const recorder = createSqlRecorder();
    const joined = (name: string, pause: number) =>
      recorder.txHost.run(async () => {
        await write(recorder, `${name} 1`);
        await Bun.sleep(pause);
        await write(recorder, `${name} 2`);
      });
    await recorder.txHost.run(async () => {
      await Promise.all([
        joined('a', 10),
        Bun.sleep(2).then(() => joined('b', 20)),
        Promise.reject(refused),
      ]).catch(() => undefined);
    });

    expect(sqls(recorder)).toEqual(['BEGIN', 'a 1', 'b 1', 'a 2', 'b 2', 'COMMIT']);
  });

  it('join: one statement takes part in the transaction, and runs on its own without one', async () => {
    const recorder = createSqlRecorder();
    const slow = (name: string) =>
      recorder.txHost.join(async () => {
        await Bun.sleep(5);
        return write(recorder, name);
      });
    await slow('alone');
    await recorder.txHost.run(async () => {
      await Promise.all([slow('joined'), Promise.reject(refused)]).catch(() => undefined);
    });

    expect(sqls(recorder)).toEqual(['alone', 'BEGIN', 'joined', 'COMMIT']);
  });

  it('a Drizzle query as the work itself is sent once, although two wait for it', async () => {
    const recorder = createSqlRecorder();
    await recorder.txHost.run(async () => {
      await Promise.all([
        recorder.txHost.run(() => write(recorder, 'by run')),
        recorder.txHost.join(() => write(recorder, 'by join')),
        Promise.reject(refused),
      ]).catch(() => undefined);
    });

    expect(sqls(recorder)).toEqual(['BEGIN', 'by run', 'by join', 'COMMIT']);
  });

  it('refuses a statement, joined work and afterCommit once it is over', async () => {
    const recorder = createSqlRecorder();
    const late = [
      () => write(recorder, 'late'),
      () => recorder.txHost.run(() => Promise.resolve()),
      () => afterCommit(() => Promise.resolve()),
    ].map((work) => async () => {
      await Bun.sleep(2);
      await work();
    });
    let works: Promise<unknown>[] = [];
    await recorder.txHost
      .run(() => {
        works = late.map((work) => work());
        return Promise.all([...works, Promise.reject(refused)]);
      })
      .catch(() => undefined);

    for (const result of await Promise.allSettled(works)) {
      expect((result as PromiseRejectedResult).reason).toBeInstanceOf(InternalServerError);
    }
    expect(sqls(recorder)).toEqual(['BEGIN', 'ROLLBACK']);
  });
});

describe('afterCommit failures in the log', () => {
  it('logs a failed query without its values and does not throw', async () => {
    const error = spyOn(logger, 'error').mockImplementation(() => undefined);
    try {
      await afterCommit(() =>
        Promise.reject(new DrizzleQueryError('select $1', ['ada@example.com'], undefined)),
      );

      expect(error.mock.calls as unknown[][]).toEqual([
        [{ err: 'Failed query: select $1' }, 'Work after a committed transaction failed'],
      ]);
    } finally {
      error.mockRestore();
    }
  });
});
