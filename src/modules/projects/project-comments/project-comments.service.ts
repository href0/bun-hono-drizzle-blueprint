import {
  projectCommentsRepository,
  ProjectCommentsRepository,
} from './project-comments.repository';
import { NotFoundError } from '../../../core/errors';
import type {
  CreateProjectCommentDto,
  ProjectCommentListQueryDto,
  UpdateProjectCommentDto,
} from './project-comments.dto';
import { projectCommentNotFoundMessage } from './project-comments.messages';
import type { ProjectComment } from '../../../database/schema';

export class ProjectCommentsService {
  constructor(private readonly repository: ProjectCommentsRepository = projectCommentsRepository) {}

  async createProjectComment(
    projectId: string,
    dto: CreateProjectCommentDto,
  ): Promise<ProjectComment> {
    return this.repository.createForParent(projectId, { ...dto });
  }

  async listProjectComments(
    projectId: string,
    query: ProjectCommentListQueryDto,
  ): Promise<{ records: ProjectComment[]; nextCursor: string | null }> {
    const { rows, nextCursor } = await this.repository.findProjectCommentList(projectId, query);
    return { records: rows, nextCursor };
  }

  async getProjectCommentById(id: string): Promise<ProjectComment> {
    const record = await this.repository.findById(id);
    if (!record) throw new NotFoundError(projectCommentNotFoundMessage(id));
    return record;
  }

  async updateProjectComment(id: string, dto: UpdateProjectCommentDto): Promise<ProjectComment> {
    const updated = await this.repository.updateById(id, dto);
    if (!updated) throw new NotFoundError(projectCommentNotFoundMessage(id));
    return updated;
  }

  async deleteProjectComment(id: string): Promise<void> {
    const deleted = await this.repository.softDeleteById(id);
    if (!deleted) throw new NotFoundError(projectCommentNotFoundMessage(id));
  }

  async restoreProjectComment(id: string): Promise<ProjectComment> {
    const restored = await this.repository.restoreById(id);
    if (!restored) throw new NotFoundError(projectCommentNotFoundMessage(id));
    return restored;
  }
}

export const projectCommentsService = new ProjectCommentsService();
