import { sql } from 'drizzle-orm';
import { check, varchar } from 'drizzle-orm/pg-core';
import {
  activeUniqueIndex,
  auditColumns,
  exactDecimal,
  parentReference,
  softDelete,
  timestamps,
  uuidPrimaryKey,
} from '../columns';
import { appTable } from '../schemas';
import { projects } from './projects.schema';

/** The size of `amount`, stated once: the column and the request field (`decimalField()`) use it. */
export const PROJECT_BUDGET_AMOUNT = { precision: 15, scale: 2 };

/** Dependent section: at most one live row per project (DependentRepository). */
export const projectBudgets = appTable(
  'project_budgets',
  {
    id: uuidPrimaryKey(),
    projectId: parentReference('project_id', () => projects.id),
    name: varchar('name', { length: 255 }).notNull(),
    /** Empty while nobody decided it: not the same as zero. */
    amount: exactDecimal('amount', PROJECT_BUDGET_AMOUNT),
    ...timestamps(),
    ...auditColumns(),
    ...softDelete(),
  },
  (table) => [
    activeUniqueIndex('project_budgets_project_unique', [table.projectId], table.deletedAt),
    // An empty amount passes: a CHECK refuses only what is false. `NaN` counts as above every number.
    check(
      'project_budgets_amount_check',
      sql`${sql.identifier('amount')} >= 0 and ${sql.identifier('amount')} <> 'NaN'`,
    ),
  ],
);

export type ProjectBudget = typeof projectBudgets.$inferSelect;
