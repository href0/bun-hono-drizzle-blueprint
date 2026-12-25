import type { SQL } from 'drizzle-orm';
import {
  DependentRepository,
  defaultTxHost,
  instantRange,
  type CursorColumns,
  type CursorPage,
  type TransactionHost,
} from '../../../database';
import { projectComments, projects, type ProjectComment } from '../../../database/schema';
import { ownedProjects } from '../projects.repository';
import type { ProjectCommentListQueryDto, ProjectCommentSortField } from './project-comments.dto';

/** The list's allowlist (D120): `project_comments_project_created_idx` holds this order. */
const PROJECT_COMMENT_LIST_COLUMNS: CursorColumns<ProjectCommentSortField> = {
  sort: { createdAt: projectComments.createdAt },
};

/** ProjectComments of a project the signed-in user owns, like the project's tasks. */
export class ProjectCommentsRepository extends DependentRepository<
  typeof projectComments,
  typeof projects
> {
  constructor(txHost: TransactionHost = defaultTxHost) {
    super(projectComments, projects, projectComments.projectId, txHost);
  }

  protected override parentScope(): SQL {
    return ownedProjects();
  }

  /** The page of the project's live rows after the query's cursor, and the cursor of the next. */
  async findProjectCommentList(
    projectId: string,
    query: ProjectCommentListQueryDto,
  ): Promise<CursorPage<ProjectComment>> {
    return this.findCursorListForParent(
      projectId,
      query,
      PROJECT_COMMENT_LIST_COLUMNS,
      instantRange(projectComments.createdAt, query.createdFrom, query.createdTo),
    );
  }
}

export const projectCommentsRepository = new ProjectCommentsRepository();
