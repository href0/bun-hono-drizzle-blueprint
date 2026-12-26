import { AsyncLocalStorage } from 'node:async_hooks';
import type { PgTransaction } from 'drizzle-orm/pg-core';
import { InternalServerError } from '../core/errors';
import { logger, safeErrorMessage } from '../core/logger';
import { db, type DrizzleDatabase } from './connection';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- PgTransaction generics differ per driver/schema; any transaction must be accepted
export type DrizzleTxOrDb = DrizzleDatabase | PgTransaction<any, any, any>;

export const transactionStorage = new AsyncLocalStorage<DrizzleTxOrDb>();

/** Work waiting for a transaction to commit, per transaction object (`afterCommit`). */
const pendingAfterCommit = new WeakMap<object, (() => Promise<unknown>)[]>();

/** Work that joined a transaction (`run`, `join`) or has a savepoint on it (`runNested`), until it ends. */
const openWork = new WeakMap<object, Set<Promise<unknown>>>();

/** Transactions with a savepoint open on them (`TransactionHost.runNested`), one at a time. */
const withOpenSavepoint = new WeakSet<object>();

/** Single writes running in a transaction (`TransactionHost.join`): a savepoint would undo them. */
const singleWrites = new WeakMap<object, number>();

/** Transactions whose COMMIT or ROLLBACK is next or done: nothing may be sent on them any more. */
const ended = new WeakSet<object>();

/** The transaction this code runs in; refuses one that is over. */
const activeTransaction = (): DrizzleTxOrDb | undefined => {
  const tx = transactionStorage.getStore();
  if (tx !== undefined && ended.has(tx)) {
    throw new InternalServerError(
      'Work was still running after its transaction had ended: await everything a transaction starts',
    );
  }
  return tx;
};

const sideBySide = (): InternalServerError =>
  new InternalServerError(
    'Work that can be undone on its own (a bulk insert, a retry) ran side by side with another write in one transaction: await one before the next',
  );

/**
 * Runs `fn` once the current transaction has committed (D63): at once outside a transaction, after
 * the outermost commit inside one, never after a rollback. Cache invalidation goes through it, so a
 * concurrent read cannot cache the old row again between the drop and the commit (R88). Work that
 * fails after the commit is logged, never thrown: the change it follows is already durable.
 */
export const afterCommit = async (fn: () => Promise<unknown>): Promise<void> => {
  const tx = activeTransaction();
  if (tx === undefined) {
    await runCommitted([fn]);
    return;
  }
  const queue = pendingAfterCommit.get(tx) ?? [];
  queue.push(fn);
  pendingAfterCommit.set(tx, queue);
};

const runCommitted = async (queue: readonly (() => Promise<unknown>)[]): Promise<void> => {
  for (const fn of queue) {
    try {
      await fn();
    } catch (error) {
      logger.error({ err: safeErrorMessage(error) }, 'Work after a committed transaction failed');
    }
  }
};

/** Runs `work` as a part of `tx`, which does not end before it. */
const partOf = async <T>(tx: object, work: Promise<T>): Promise<T> => {
  // A Drizzle query is sent by every `then`: `endWork` must wait for this promise, not send it again.
  const running = Promise.resolve(work);
  const open = openWork.get(tx) ?? new Set();
  openWork.set(tx, open.add(running));
  try {
    return await running;
  } finally {
    open.delete(running);
  }
};

/**
 * Waits for the work still running in `tx`, so that COMMIT or ROLLBACK comes after its last
 * statement (D125). `Promise.all` rejects with the first error and leaves the rest running. What that
 * sends after the end is refused, so a caller that caught the error and commits would store half of
 * it, e.g. an update without its `record_changes` row. Work that never ends keeps the transaction
 * open: it needs a timeout.
 */
const endWork = async (tx: object): Promise<void> => {
  // Only the end matters here: an error of that work goes to whoever started it.
  const open = openWork.get(tx) ?? new Set();
  while (open.size > 0) await Promise.allSettled(open);
  ended.add(tx);
};

/** Runs `fn` with `tx` active. After a throw nobody asks for the work it queued with `afterCommit`. */
const runScoped = async <T>(tx: object, fn: () => Promise<T>): Promise<T> => {
  try {
    return await transactionStorage.run(tx as DrizzleTxOrDb, fn);
  } finally {
    await endWork(tx);
  }
};

/** Runs and forgets the work queued on `tx` (only after its commit). */
const flushAfterCommit = async (tx: object): Promise<void> => {
  const queue = pendingAfterCommit.get(tx) ?? [];
  pendingAfterCommit.delete(tx);
  await runCommitted(queue);
};

/** Leaves the work queued on the savepoint `inner` to the transaction around it. */
const passAfterCommit = (inner: object, outer: object): void => {
  const queue = pendingAfterCommit.get(inner) ?? [];
  pendingAfterCommit.delete(inner);
  if (queue.length > 0) {
    pendingAfterCommit.set(outer, [...(pendingAfterCommit.get(outer) ?? []), ...queue]);
  }
};

/** Runs `fn` in a savepoint of `outer`; work it queued with `afterCommit` then waits for `outer`. */
const inSavepoint = async <T>(outer: DrizzleTxOrDb, fn: () => Promise<T>): Promise<T> => {
  let opened: object | undefined;
  const result = await outer.transaction(async (tx) => {
    opened = tx;
    return runScoped(tx, fn);
  });
  if (opened !== undefined) passAfterCommit(opened, outer);
  return result;
};

/**
 * Tests of services: runs `fn` inside a stand-in transaction `tx` (repositories are fakes) and,
 * when `fn` succeeds, the work it queued with `afterCommit` — as a commit would. Every call has a
 * transaction of its own, also when a test passes one object to several.
 */
export const runInFakeTransaction = async <T>(tx: object, fn: () => Promise<T>): Promise<T> => {
  const own = Object.create(tx) as object;
  const result = await runScoped(own, fn);
  await flushAfterCommit(own);
  return result;
};

export class TransactionHost {
  /** `root` is the connection used outside a transaction; tests inject a recording one. */
  constructor(private readonly root: DrizzleDatabase = db) {}

  /**
   * Returns current active transaction client if inside @Transactional() / runInTransaction,
   * otherwise returns the root connection.
   */
  get tx(): DrizzleTxOrDb {
    return activeTransaction() ?? this.root;
  }

  /**
   * Runs `fn` in a transaction on the root connection (commit on success, rollback on throw), then
   * the work `fn` queued with `afterCommit`. Inside an active transaction `fn` joins it instead of
   * opening a nested one; its queued work then waits for that outer commit. The transaction ends only
   * after everything that joined it, and refuses what is sent later.
   */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const active = activeTransaction();
    if (active !== undefined) return partOf(active, fn());
    let opened: object | undefined;
    const result = await this.root.transaction(async (tx) => {
      opened = tx;
      return runScoped(tx, fn);
    });
    if (opened !== undefined) await flushAfterCommit(opened);
    return result;
  }

  /**
   * For a write of one statement: like `run`, the active transaction ends only after it, but without
   * one it is sent alone, with no BEGIN and COMMIT around it. Without that wait, the error of a write
   * refused while COMMIT is on its way is lost: the driver only says that all was rolled back. Not
   * next to a savepoint (`runNested`), which would undo it although it was reported as done.
   */
  async join<T>(statement: () => Promise<T>): Promise<T> {
    const active = activeTransaction();
    if (active === undefined) return statement();
    if (withOpenSavepoint.has(active)) throw sideBySide();
    singleWrites.set(active, (singleWrites.get(active) ?? 0) + 1);
    try {
      return await partOf(active, statement());
    } finally {
      singleWrites.set(active, (singleWrites.get(active) ?? 1) - 1);
    }
  }

  /**
   * Like `run`, but a throw undoes exactly the writes of `fn`, also inside an active transaction:
   * there `fn` gets a savepoint, so the caller may catch the error and go on. With `run` a failed
   * statement ends the whole transaction, and what `fn` wrote before an error of its own stays.
   *
   * One after another, never side by side (`Promise.all`), nor next to a single write (`join`): a
   * transaction is one connection, and undoing a savepoint undoes all that was sent after it,
   * although that was reported as done.
   */
  async runNested<T>(fn: () => Promise<T>): Promise<T> {
    const outer = activeTransaction();
    if (outer === undefined) return this.run(fn);
    if (withOpenSavepoint.has(outer) || (singleWrites.get(outer) ?? 0) > 0) throw sideBySide();
    withOpenSavepoint.add(outer);
    try {
      return await partOf(outer, inSavepoint(outer, fn));
    } finally {
      withOpenSavepoint.delete(outer);
    }
  }
}

export const defaultTxHost = new TransactionHost();
