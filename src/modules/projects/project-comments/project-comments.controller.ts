import {
  asyncHandler,
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../../core/middlewares';
import { ApiResponse } from '../../../core/response';
import { projectCommentsService, ProjectCommentsService } from './project-comments.service';
import {
  toProjectCommentResponse,
  toProjectCommentListResponse,
} from './project-comments.transformer';
import type { UuidParamDto } from '../../../core/dto/common.dto';
import type {
  CreateProjectCommentDto,
  ProjectCommentListQueryDto,
  ProjectCommentParentParamDto,
  UpdateProjectCommentDto,
} from './project-comments.dto';
import { PROJECT_COMMENT_MESSAGES } from './project-comments.messages';

export class ProjectCommentsController {
  constructor(private readonly service: ProjectCommentsService = projectCommentsService) {}

  create = asyncHandler(async (c) => {
    const { projectId } = getValidatedParams<ProjectCommentParentParamDto>(c);
    const dto = getValidatedBody<CreateProjectCommentDto>(c);
    const created = await this.service.createProjectComment(projectId, dto);

    return new ApiResponse(
      toProjectCommentResponse(created),
      PROJECT_COMMENT_MESSAGES.CREATED,
      201,
    );
  });

  list = asyncHandler(async (c) => {
    const { projectId } = getValidatedParams<ProjectCommentParentParamDto>(c);
    const query = getValidatedQuery<ProjectCommentListQueryDto>(c);
    const { records, nextCursor } = await this.service.listProjectComments(projectId, query);

    return new ApiResponse(
      toProjectCommentListResponse(records),
      PROJECT_COMMENT_MESSAGES.LIST_RETRIEVED,
      200,
      { perPage: query.perPage, nextCursor },
    );
  });

  getById = asyncHandler(async (c) => {
    const param = getValidatedParams<UuidParamDto>(c);
    const record = await this.service.getProjectCommentById(param.id);

    return new ApiResponse(
      toProjectCommentResponse(record),
      PROJECT_COMMENT_MESSAGES.RETRIEVED,
      200,
    );
  });

  update = asyncHandler(async (c) => {
    const param = getValidatedParams<UuidParamDto>(c);
    const dto = getValidatedBody<UpdateProjectCommentDto>(c);
    const updated = await this.service.updateProjectComment(param.id, dto);

    return new ApiResponse(
      toProjectCommentResponse(updated),
      PROJECT_COMMENT_MESSAGES.UPDATED,
      200,
    );
  });

  remove = asyncHandler(async (c) => {
    const param = getValidatedParams<UuidParamDto>(c);
    await this.service.deleteProjectComment(param.id);

    return new ApiResponse(null, PROJECT_COMMENT_MESSAGES.DELETED, 200);
  });

  restore = asyncHandler(async (c) => {
    const param = getValidatedParams<UuidParamDto>(c);
    const restored = await this.service.restoreProjectComment(param.id);

    return new ApiResponse(
      toProjectCommentResponse(restored),
      PROJECT_COMMENT_MESSAGES.RESTORED,
      200,
    );
  });
}

export const projectCommentsController = new ProjectCommentsController();
