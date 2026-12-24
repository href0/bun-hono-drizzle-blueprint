import type { SQL } from 'drizzle-orm';
import { DependentRepository, defaultTxHost, type TransactionHost } from '../../../database';
import { projectBudgets, projects } from '../../../database/schema';
import { ownedProjects } from '../projects.repository';

/**
 * The projectBudget of a project the signed-in user owns (at most one live row): under another
 * owner's project every read and write is a 404. When the domain needs it, override
 * `assertParentWritable(parent)` to refuse writes by the parent's state (e.g. submitted).
 */
export class ProjectBudgetsRepository extends DependentRepository<
  typeof projectBudgets,
  typeof projects
> {
  constructor(txHost: TransactionHost = defaultTxHost) {
    super(projectBudgets, projects, projectBudgets.projectId, txHost);
  }

  protected override parentScope(): SQL {
    return ownedProjects();
  }
}

export const projectBudgetsRepository = new ProjectBudgetsRepository();
