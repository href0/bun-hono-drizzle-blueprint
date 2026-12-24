import { and, eq, type SQL } from 'drizzle-orm';
import {
  BaseRepository,
  defaultTxHost,
  instantRange,
  scopeUserId,
  type ListColumns,
  type TransactionHost,
} from '../../database';
import { projects, type Project } from '../../database/schema';
import type { ProjectListQueryDto, ProjectSortField } from './projects.dto';

/** The list's allowlist (D41): sortable fields → columns, and the columns `q` searches. */
const PROJECT_LIST_COLUMNS: ListColumns<ProjectSortField> = {
  sort: {
    createdAt: projects.createdAt,
    updatedAt: projects.updatedAt,
    name: projects.name,
  },
  search: [projects.name],
};

/**
 * The projects of the signed-in user (D108). The one definition of who sees a project: this
 * repository uses it as `rowScope()`, the repositories of its dependents as `parentScope()`.
 */
export const ownedProjects = (): SQL => eq(projects.ownerId, scopeUserId());

/** Projects of their owner only: another user's project is a 404 on every route. */
export class ProjectsRepository extends BaseRepository<typeof projects, 'ownerId'> {
  constructor(txHost: TransactionHost = defaultTxHost) {
    super(projects, txHost);
  }

  protected override rowScope(): SQL {
    return ownedProjects();
  }

  protected override scopeValues(): { ownerId: string } {
    return { ownerId: scopeUserId() };
  }

  /** A page of the owner's live rows matching the list query, and the total under the same filters. */
  async findProjectList(query: ProjectListQueryDto): Promise<{ rows: Project[]; total: number }> {
    return this.findList(
      query,
      PROJECT_LIST_COLUMNS,
      and(
        query.isActive === undefined ? undefined : eq(projects.isActive, query.isActive),
        instantRange(projects.createdAt, query.createdFrom, query.createdTo),
      ),
    );
  }
}

export const projectsRepository = new ProjectsRepository();
