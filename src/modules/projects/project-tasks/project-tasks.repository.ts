import type { SQL } from 'drizzle-orm';
import {
  DependentRepository,
  defaultTxHost,
  instantRange,
  // files:start
  listCondition,
  type CursorPage,
  // files:end
  type ListColumns,
  type TransactionHost,
} from '../../../database';
import { projectTasks, projects, type ProjectTask } from '../../../database/schema';
import { ownedProjects } from '../projects.repository';
import type { ProjectTaskListQueryDto, ProjectTaskSortField } from './project-tasks.dto';
// files:start
import type { ProjectTaskExportQueryDto } from './project-tasks.dto';

/** Rows of one query of an export: large, and each still a short query. */
const EXPORT_PAGE_ROWS = 1000;
// files:end

/** The list's allowlist (D41): sortable fields → columns, and the columns `q` searches. */
const PROJECT_TASK_LIST_COLUMNS: ListColumns<ProjectTaskSortField> = {
  sort: {
    createdAt: projectTasks.createdAt,
    updatedAt: projectTasks.updatedAt,
    name: projectTasks.name,
  },
  search: [projectTasks.name],
};

/**
 * ProjectTasks of a project the signed-in user owns: under another owner's project every read and
 * write is a 404. When the domain needs it, override `assertParentWritable(parent)` to refuse
 * writes by the parent's state (e.g. submitted).
 */
export class ProjectTasksRepository extends DependentRepository<
  typeof projectTasks,
  typeof projects
> {
  constructor(txHost: TransactionHost = defaultTxHost) {
    super(projectTasks, projects, projectTasks.projectId, txHost);
  }

  protected override parentScope(): SQL {
    return ownedProjects();
  }

  /** A page of the project's live rows matching the list query, and the total. */
  async findProjectTaskList(
    projectId: string,
    query: ProjectTaskListQueryDto,
  ): Promise<{ rows: ProjectTask[]; total: number }> {
    return this.findListForParent(
      projectId,
      query,
      PROJECT_TASK_LIST_COLUMNS,
      instantRange(projectTasks.createdAt, query.createdFrom, query.createdTo),
    );
  }

  // files:start
  /** How many rows the export of `query` holds: the same scope and filters as its pages. */
  async countProjectTaskExport(
    projectId: string,
    query: ProjectTaskExportQueryDto,
  ): Promise<number> {
    return this.countForParent(
      projectId,
      listCondition(
        query,
        PROJECT_TASK_LIST_COLUMNS,
        instantRange(projectTasks.createdAt, query.createdFrom, query.createdTo),
      ),
    );
  }

  /** The page of an export after `cursor`, newest first (D120): like the list, without its page. */
  async findProjectTaskExportPage(
    projectId: string,
    query: ProjectTaskExportQueryDto,
    cursor: string | undefined,
  ): Promise<CursorPage<ProjectTask>> {
    return this.findCursorListForParent(
      projectId,
      { perPage: EXPORT_PAGE_ROWS, cursor, q: query.q },
      { sort: { createdAt: projectTasks.createdAt }, search: PROJECT_TASK_LIST_COLUMNS.search },
      instantRange(projectTasks.createdAt, query.createdFrom, query.createdTo),
    );
  }
  // files:end
}

export const projectTasksRepository = new ProjectTasksRepository();
