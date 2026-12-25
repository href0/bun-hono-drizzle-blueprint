import type { ProjectComment } from '../../../database/schema';
import type { ProjectCommentResponse } from './project-comments.dto';

export const toProjectCommentResponse = (entity: ProjectComment): ProjectCommentResponse => ({
  id: entity.id,
  projectId: entity.projectId,
  body: entity.body,
  createdAt: entity.createdAt,
  updatedAt: entity.updatedAt,
});

export const toProjectCommentListResponse = (
  entities: ProjectComment[],
): ProjectCommentResponse[] => entities.map(toProjectCommentResponse);
