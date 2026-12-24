import { z } from 'zod';
import { decimalField } from '../../../core/dto/decimal.dto';
import { decimalString, isoInstant } from '../../../core/openapi';
import { PROJECT_BUDGET_AMOUNT } from '../../../database/schema';

/** The parent in the path: `/projects/:projectId/budget`. */
export const projectBudgetParentParamSchema = z.object({
  projectId: z.guid(),
});

export type ProjectBudgetParentParamDto = z.infer<typeof projectBudgetParentParamSchema>;

export const saveProjectBudgetSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  /** Left out: the stored amount stays; `null`: cleared. */
  amount: decimalField({ ...PROJECT_BUDGET_AMOUNT, min: '0' })
    .nullable()
    .optional(),
});

export type SaveProjectBudgetDto = z.infer<typeof saveProjectBudgetSchema>;

export const projectBudgetResponseSchema = z.object({
  id: z.guid(),
  projectId: z.guid(),
  name: z.string(),
  amount: decimalString().nullable(),
  createdAt: isoInstant(),
  updatedAt: isoInstant(),
});

export type ProjectBudgetResponse = z.infer<typeof projectBudgetResponseSchema>;
