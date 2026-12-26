# Declarative Transactions — Implementation Guide

Read this file when: implementing atomic business operations, writing Repository classes, or using `@Transactional()` / `runInTransaction()`.

---

## 1. How It Works: Bun Native `AsyncLocalStorage`

Transaction propagation uses `AsyncLocalStorage` to store the active Drizzle transaction instance across async execution chains without manually threading client arguments through services.

```
@Transactional() / runInTransaction()  =  defaultTxHost.run(fn)
  ├── Checks if transaction context already exists (Supports Nested Context)
  ├── If root: opens root.transaction(async (tx) => ...)   (root = `db`, or the connection injected into `new TransactionHost(root)`)
  │     ├── Stores `tx` in AsyncLocalStorage
  │     ├── Executes service method
  │     └── If no error thrown → COMMIT
  │     └── If exception thrown → ROLLBACK
  └── Repositories query `this.txHost.tx`, automatically resolving active `tx` or root `db`
```

### 1.1 Work that can be undone on its own: `txHost.runNested()`

A nested `@Transactional()` joins the transaction around it: when a statement fails, PostgreSQL refuses everything after it, and only a rollback of the whole is left. `runNested(fn)` (repositories only, like the rest of `TransactionHost`) gives `fn` a savepoint instead: a throw undoes exactly what `fn` wrote, and the caller may catch the error and go on. Without a transaction it opens one, like `run`. Work queued with `afterCommit` inside waits for the outermost commit, and is dropped with the savepoint.

- The base repositories use it for bulk inserts and `retryUnique()` ([database.md](database.md) §6); a module repository seldom needs it itself.
- **One after another, never side by side**: a transaction is one connection, and undoing one savepoint undoes those opened after it, although their work was reported as done. A second one next to an open one is refused with an error, and so is a `create` or an `append`. A write of several statements next to it (`Promise.all([createMany(…), updateById(…)])`) cannot be recognized: when the savepoint fails it is undone in part, an update possibly without its audit row `[review-only]`.
- A savepoint stays until the transaction ends (the driver does not release it): a handful per transaction, not one per row of a long list.

### 1.2 A transaction ends after everything that joined it (D125)

`Promise.all` rejects with the first error and leaves the rest running. Before COMMIT or ROLLBACK a transaction, and a savepoint likewise, therefore waits for what joined it and still runs: a method with `@Transactional()`, and every write of the base repositories (`create`, `updateById`, a bulk insert). What is sent after that is refused with an `InternalServerError`, and by the driver too (D126), except after a savepoint that succeeded: a statement that took its client before that end (`insert(t).values({ x: await … })`) still goes into the transaction around it, so await its values first `[review-only]`. Refusing alone would not be enough: a caller that catches the error and goes on would commit half of what still runs, e.g. an update without its `record_changes` row.

- **Await what you start, one after another.** Writes side by side are not faster: a transaction is one connection.
- **Nothing without an end**: work that still runs keeps the connection and its row locks, also when the transaction has failed already. A call to anything but the database needs a timeout ([integrations.md](integrations.md)).
- **A single statement a repository sends itself through `this.txHost.tx` is not waited for**: every read, and a write of its own. When PostgreSQL refuses one while COMMIT is on its way, the transaction fails as a whole, but only with `TRANSACTION_ROLLED_BACK`: the error of the statement, which a 409 is made from, is lost. A write that may run next to others joins with `this.txHost.join(() => this.txHost.tx.insert(…)…)`.
- **A lost connection ends the transaction at once** (D126), without waiting for what joined it: it fails, its `afterCommit` work is dropped, and what still runs goes on, but whatever it sends is refused, never sent in the transaction of another request. When the connection is lost while COMMIT is on its way nobody can tell whether it was stored: a client that tries again must send a value the database keeps unique, e.g. its own reference (R47).
- **A caller that catches the error and goes on** commits what the others wrote. When PostgreSQL refused one of those writes outside a savepoint, nothing is stored and the transaction fails with that error. A step of several writes is whole or absent only when it is `@Transactional()` itself; otherwise the writes it had not sent yet are refused, and the earlier ones stay.

---

## 2. Using `TransactionHost` in Repositories

> **ESLint Guard**: Importing `db` / `sqlClient` or `database/connection` in `src/modules/**` is prohibited by ESLint (`no-restricted-syntax` / `no-restricted-imports`) and dependency-cruiser (`no-module-direct-db-connection`). Repositories MUST use `TransactionHost`.

A module repository extends the base for its table kind (`BaseRepository`, `ChildRepository`, `DependentRepository`, `AppendOnlyRepository`, `ReadOnlyRepository` — [database.md §6](database.md)); the bases run every write in a transaction on `this.txHost` (joining the caller's, if any) and audit it. Custom lookups query `this.txHost.tx` directly — never through a variable (ESLint `TX_ALIAS_RULES`).

```typescript
import { eq } from 'drizzle-orm';
import { BaseRepository, defaultTxHost, type TransactionHost } from '../../database';
import { users, type User } from '../../database/schema';

export class UsersRepository extends BaseRepository<typeof users> {
  constructor(txHost: TransactionHost = defaultTxHost) {
    super(users, txHost, { redact: ['passwordHash'] });
  }

  // findById, findPage, count, create, updateById, softDeleteById, restoreById come from the base.
  async findByEmail(email: string): Promise<User | null> {
    const rows = await this.txHost.tx
      .select()
      .from(users)
      .where(this.scoped(eq(users.email, email))) // live rows only
      .limit(1);
    return rows.at(0) ?? null;
  }
}
```

---

## 3. Usage in Services: `@Transactional()` or `runInTransaction()`

- Mark a method `@Transactional()` when it combines steps that must be atomic (check then write, several writes). Base-repository methods are transactional on their own and join the service's transaction.
- Pure reads need no transaction (they use the pool).

> **ESLint Guard** (`TRANSACTIONAL_RULES`, `TX_HOST_IMPORT_PATTERN`): `@Transactional()` is accepted only in `*.service.ts`; `TransactionHost` / `defaultTxHost` / `transactionStorage` only in repositories and `*.queries.ts` (module tests may use them).

### Decorator Pattern:
```typescript
import { Transactional } from '../../database';

export class OrdersService {
  constructor(
    private readonly ordersRepo: OrdersRepository,
    private readonly stockRepo: StockRepository,
  ) {}

  @Transactional()
  async placeOrder(orderDto: CreateOrderDto): Promise<Order> {
    const order = await this.ordersRepo.create(orderDto);
    await this.stockRepo.decrementStock(orderDto.productId, orderDto.quantity);
    // If decrementStock throws an error, the entire order creation is rolled back automatically
    return order;
  }
}
```

### Functional Pattern:
```typescript
import { runInTransaction } from '../../database';

export class OrdersService {
  async placeOrder(orderDto: CreateOrderDto): Promise<Order> {
    return runInTransaction(async () => {
      const order = await this.ordersRepo.create(orderDto);
      await this.stockRepo.decrementStock(orderDto.productId, orderDto.quantity);
      return order;
    });
  }
}
```

---

## 4. Unit Testing Repositories with the SQL Recorder

Inject the recorder's `TransactionHost` (`test/helpers/sql-recorder.ts`) and assert the SQL that is sent. Its Drizzle instance is real (production driver and schema); only the network is fake, so filters, ordering, paging, column mapping (`Temporal`) and `BEGIN` / `COMMIT` / `ROLLBACK` are all visible. Do not hand-write mocks of the `select().from().where()` chain: they return the same rows whatever the condition.

```typescript
import { beforeEach, describe, expect, it } from 'bun:test';
import { UsersRepository } from './users.repository';
import { users } from '../../database/schema';
import { createSqlRecorder, rowOf } from '../../../test/helpers/sql-recorder';

describe('UsersRepository (Unit)', () => {
  const recorder = createSqlRecorder();
  const repo = new UsersRepository(recorder.txHost);

  beforeEach(() => {
    recorder.reset();
  });

  it('findByEmail filters by email', async () => {
    recorder.respondWith([rowOf(users, sampleUser)]); // one result set per upcoming query

    expect(await repo.findByEmail(sampleUser.email)).toEqual(sampleUser);
    expect(recorder.statements).toEqual([
      { sql: 'select "id", … from "users" where "users"."email" = $1', params: [sampleUser.email] },
    ]);
  });

  it('rolls back when the work fails', async () => {
    await recorder.txHost.run(async () => { /* … */ throw failure; }).catch(() => undefined);

    expect(recorder.statements.at(-1)?.sql).toBe('ROLLBACK');
  });
});
```

- A query with nothing queued gets no rows; partial selects take raw rows (`respondWith([[5]])` for a count).
- The recorder proves what is **sent**, not how PostgreSQL reacts (constraints, partial indexes, `FOR UPDATE` locks) — that is the integration suite.
- Work that must wait for the commit — cache invalidation (R88) — is queued with `afterCommit(fn)` (services import it with `Transactional` from `transactional.decorator.ts`; `transaction-host.ts` itself stays repository-only, R32): it runs after the outermost commit, at once without a transaction, never after a rollback. Service tests with fake repositories wrap the call in `runInFakeTransaction({}, fn)`, which commits the stand-in (runs the queued work) when `fn` succeeds.
- `@Transactional()` / `runInTransaction()` use `defaultTxHost` (the real pool). Code that must be tested transactionally opens its transaction through its injected host (`this.txHost.run(...)`); a repository call inside joins it.
