import type { ProjectBudget } from '../../../database/schema';
import type { ProjectBudgetResponse } from './project-budgets.dto';

export const toProjectBudgetResponse = (entity: ProjectBudget): ProjectBudgetResponse => ({
  id: entity.id,
  projectId: entity.projectId,
  name: entity.name,
  amount: entity.amount,
  createdAt: entity.createdAt,
  updatedAt: entity.updatedAt,
});
