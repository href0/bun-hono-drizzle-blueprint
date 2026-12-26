/**
 * Test-only tables and repositories for the generic data-layer behaviour: a header
 * (`test_orders`, standalone shape with soft delete), its detail (`test_order_lines`), two dependent
 * tables of it (D33: `test_order_notes` 1:N, `test_order_shipments` 1:1) and a record table
 * (`test_events`), rows and records that belong to a user (`test_documents`, `test_activities`,
 * D107), rows with an exact decimal (`test_prices`, D113), and rows with a number the application
 * makes up (`test_invoices`, D124). Not exported from the schema barrel, so drizzle-kit never
 * migrates them.
 */
import { eq, sql, type SQL } from 'drizzle-orm';
import { check, index, integer, text, uuid, varchar } from 'drizzle-orm/pg-core';
import { Temporal } from 'temporal-polyfill';
import { AppendOnlyRepository } from '../../src/database/append-only.repository';
import { BaseRepository } from '../../src/database/base.repository';
import { ChildRepository } from '../../src/database/child.repository';
import { DependentRepository } from '../../src/database/dependent.repository';
import { ReadOnlyRepository } from '../../src/database/read-only.repository';
import { scopeUserId } from '../../src/database/row-scope';
import { refRoles } from '../../src/database/schema/reference/ref-roles.schema';
import {
  activeUniqueIndex,
  auditColumns,
  exactDecimal,
  parentReference,
  sequentialPrimaryKey,
  softDelete,
  timestamps,
  uuidPrimaryKey,
} from '../../src/database/schema/columns';
import { appTable } from '../../src/database/schema/schemas';
import type { TransactionHost } from '../../src/database/transaction-host';

export const testOrders = appTable('test_orders', {
  id: uuidPrimaryKey(),
  code: varchar('code', { length: 50 }).notNull(),
  note: text('note'),
  secret: text('secret'),
  ...timestamps(),
  ...auditColumns(),
  ...softDelete(),
});

export const testOrderLines = appTable(
  'test_order_lines',
  {
    id: uuidPrimaryKey(),
    orderId: parentReference('order_id', () => testOrders.id),
    item: varchar('item', { length: 50 }).notNull(),
    qty: integer('qty').notNull(),
    ...timestamps(),
    ...auditColumns(),
  },
  (table) => [index('test_order_lines_order_idx').on(table.orderId)],
);

/** Dependent, 1:N: own soft delete, always under one order. */
export const testOrderNotes = appTable(
  'test_order_notes',
  {
    id: uuidPrimaryKey(),
    orderId: parentReference('order_id', () => testOrders.id),
    body: varchar('body', { length: 200 }).notNull(),
    ...timestamps(),
    ...auditColumns(),
    ...softDelete(),
  },
  (table) => [index('test_order_notes_order_idx').on(table.orderId)],
);

/** Dependent, 1:1: at most one live shipment per order. */
export const testOrderShipments = appTable(
  'test_order_shipments',
  {
    id: uuidPrimaryKey(),
    orderId: parentReference('order_id', () => testOrders.id),
    carrier: varchar('carrier', { length: 50 }).notNull(),
    ...timestamps(),
    ...auditColumns(),
    ...softDelete(),
  },
  (table) => [
    activeUniqueIndex('test_order_shipments_order_unique', [table.orderId], table.deletedAt),
  ],
);

/** A record table (append-only, sequential key). */
export const testEvents = appTable('test_events', {
  id: sequentialPrimaryKey(),
  kind: varchar('kind', { length: 50 }).notNull(),
  ...timestamps(),
});

/** Records that belong to a user. */
export const testActivities = appTable(
  'test_activities',
  {
    id: sequentialPrimaryKey(),
    ownerId: uuid('owner_id').notNull(),
    kind: varchar('kind', { length: 50 }).notNull(),
    ...timestamps(),
  },
  (table) => [index('test_activities_owner_idx').on(table.ownerId, table.id)],
);

/** Standalone rows that belong to a user (no foreign key: the owner's id is all the scope needs). */
export const testDocuments = appTable('test_documents', {
  id: uuidPrimaryKey(),
  ownerId: uuid('owner_id').notNull(),
  title: varchar('title', { length: 50 }).notNull(),
  ...timestamps(),
  ...auditColumns(),
  ...softDelete(),
});

/** Details of a document. */
export const testDocumentPages = appTable(
  'test_document_pages',
  {
    id: uuidPrimaryKey(),
    documentId: parentReference('document_id', () => testDocuments.id),
    body: varchar('body', { length: 50 }).notNull(),
    ...timestamps(),
    ...auditColumns(),
  },
  (table) => [index('test_document_pages_document_idx').on(table.documentId)],
);

/** Rows with an exact decimal, more digits than a JavaScript number holds. */
export const testPrices = appTable(
  'test_prices',
  {
    id: uuidPrimaryKey(),
    amount: exactDecimal('amount', { precision: 20, scale: 2 }),
    ...timestamps(),
    ...auditColumns(),
    ...softDelete(),
  },
  () => [
    check(
      'test_prices_amount_check',
      sql`${sql.identifier('amount')} >= 0 and ${sql.identifier('amount')} <> 'NaN'`,
    ),
  ],
);

/** A number the application makes up, unique per owner, and a reference the client chooses. */
export const testInvoices = appTable(
  'test_invoices',
  {
    id: uuidPrimaryKey(),
    ownerId: uuid('owner_id').notNull(),
    number: varchar('number', { length: 50 }).notNull(),
    reference: varchar('reference', { length: 50 }).notNull(),
    ...timestamps(),
    ...auditColumns(),
    ...softDelete(),
  },
  (table) => [
    activeUniqueIndex(
      'test_invoices_owner_number_unique',
      [table.ownerId, table.number],
      table.deletedAt,
    ),
    activeUniqueIndex('test_invoices_reference_unique', [table.reference], table.deletedAt),
  ],
);

export type TestInvoice = typeof testInvoices.$inferSelect;
export type TestPrice = typeof testPrices.$inferSelect;
export type TestDocument = typeof testDocuments.$inferSelect;
export type TestOrder = typeof testOrders.$inferSelect;
export type TestOrderLine = typeof testOrderLines.$inferSelect;
export type TestOrderNote = typeof testOrderNotes.$inferSelect;

export class TestOrdersRepository extends BaseRepository<typeof testOrders> {
  constructor(txHost: TransactionHost) {
    super(testOrders, txHost, { redact: ['secret'] });
  }
}

export class TestOrderLinesRepository extends ChildRepository<
  typeof testOrderLines,
  typeof testOrders
> {
  constructor(txHost: TransactionHost) {
    super(testOrderLines, testOrders, testOrderLines.orderId, txHost);
  }
}

export class TestOrderNotesRepository extends DependentRepository<
  typeof testOrderNotes,
  typeof testOrders
> {
  constructor(txHost: TransactionHost) {
    super(testOrderNotes, testOrders, testOrderNotes.orderId, txHost);
  }
}

export class TestOrderShipmentsRepository extends DependentRepository<
  typeof testOrderShipments,
  typeof testOrders
> {
  constructor(txHost: TransactionHost) {
    super(testOrderShipments, testOrders, testOrderShipments.orderId, txHost);
  }
}

export class TestEventsRepository extends AppendOnlyRepository<typeof testEvents> {
  constructor(txHost: TransactionHost) {
    super(testEvents, txHost);
  }
}

/** Activities of the signed-in user only (D107). */
export class TestActivitiesRepository extends AppendOnlyRepository<
  typeof testActivities,
  'ownerId'
> {
  constructor(txHost: TransactionHost) {
    super(testActivities, txHost);
  }

  protected override rowScope(): SQL {
    return eq(testActivities.ownerId, scopeUserId());
  }

  protected override scopeValues(): { ownerId: string } {
    return { ownerId: scopeUserId() };
  }
}

export class RefRolesRepository extends ReadOnlyRepository<typeof refRoles> {
  constructor(txHost: TransactionHost) {
    super(refRoles, txHost);
  }
}

export class TestPricesRepository extends BaseRepository<typeof testPrices> {
  constructor(txHost: TransactionHost) {
    super(testPrices, txHost);
  }
}

const ownedDocuments = (): SQL => eq(testDocuments.ownerId, scopeUserId());

/** Documents of the signed-in user only (D107). */
export class TestDocumentsRepository extends BaseRepository<typeof testDocuments, 'ownerId'> {
  constructor(txHost: TransactionHost) {
    super(testDocuments, txHost);
  }

  protected override rowScope(): SQL {
    return ownedDocuments();
  }

  protected override scopeValues(): { ownerId: string } {
    return { ownerId: scopeUserId() };
  }
}

/** Invoices of the signed-in user, numbered by `nextNumber`. */
export class TestInvoicesRepository extends BaseRepository<typeof testInvoices, 'ownerId'> {
  constructor(txHost: TransactionHost) {
    super(testInvoices, txHost);
  }

  protected override rowScope(): SQL {
    return eq(testInvoices.ownerId, scopeUserId());
  }

  protected override scopeValues(): { ownerId: string } {
    return { ownerId: scopeUserId() };
  }

  async createNumbered(
    reference: string,
    nextNumber: () => string,
    index = 'test_invoices_owner_number_unique',
  ): Promise<TestInvoice> {
    return this.retryUnique(index, () => this.create({ reference, number: nextNumber() }));
  }
}

/** The same table without the scope: what an administrator's route or a job uses (D109). */
export class TestAllDocumentsRepository extends BaseRepository<typeof testDocuments> {
  constructor(txHost: TransactionHost) {
    super(testDocuments, txHost);
  }
}

export class TestDocumentPagesRepository extends ChildRepository<
  typeof testDocumentPages,
  typeof testDocuments
> {
  constructor(txHost: TransactionHost) {
    super(testDocumentPages, testDocuments, testDocumentPages.documentId, txHost);
  }

  protected override parentScope(): SQL {
    return ownedDocuments();
  }
}

const AT = Temporal.Instant.from('2026-10-05T03:00:00Z');

export const ORDER_ID = '0192f1d0-0000-7000-8000-000000000001';
export const OTHER_ORDER_ID = '0192f1d0-0000-7000-8000-000000000002';

export const anOrder = (overrides: Partial<TestOrder> = {}): TestOrder => ({
  id: ORDER_ID,
  code: 'ORD-1',
  note: null,
  secret: 'top-secret',
  createdAt: AT,
  updatedAt: AT,
  createdBy: 'user:creator',
  updatedBy: 'user:creator',
  deletedAt: null,
  ...overrides,
});

export const aLine = (id: string, overrides: Partial<TestOrderLine> = {}): TestOrderLine => ({
  id,
  orderId: ORDER_ID,
  item: `item-${id.slice(-1)}`,
  qty: 1,
  createdAt: AT,
  updatedAt: AT,
  createdBy: 'user:creator',
  updatedBy: 'user:creator',
  ...overrides,
});
