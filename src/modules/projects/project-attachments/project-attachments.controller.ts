import {
  asyncHandler,
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../../core/middlewares';
import { ApiResponse, DownloadResponse } from '../../../core/response';
import {
  projectAttachmentsService,
  ProjectAttachmentsService,
} from './project-attachments.service';
import {
  toProjectAttachmentResponse,
  toProjectAttachmentListResponse,
} from './project-attachments.transformer';
import type { UuidParamDto } from '../../../core/dto/common.dto';
import type {
  CreateProjectAttachmentDto,
  ProjectAttachmentContentQueryDto,
  ProjectAttachmentListQueryDto,
  ProjectAttachmentParentParamDto,
} from './project-attachments.dto';
import { PROJECT_ATTACHMENT_MESSAGES } from './project-attachments.messages';

export class ProjectAttachmentsController {
  constructor(private readonly service: ProjectAttachmentsService = projectAttachmentsService) {}

  create = asyncHandler(async (c) => {
    const { projectId } = getValidatedParams<ProjectAttachmentParentParamDto>(c);
    const dto = getValidatedBody<CreateProjectAttachmentDto>(c);
    const created = await this.service.createProjectAttachment(projectId, dto);

    return new ApiResponse(
      toProjectAttachmentResponse(created),
      PROJECT_ATTACHMENT_MESSAGES.CREATED,
      201,
    );
  });

  list = asyncHandler(async (c) => {
    const { projectId } = getValidatedParams<ProjectAttachmentParentParamDto>(c);
    const query = getValidatedQuery<ProjectAttachmentListQueryDto>(c);
    const { records, total } = await this.service.listProjectAttachments(projectId, query);
    const totalPages = Math.ceil(total / query.perPage) || 1;

    return new ApiResponse(
      toProjectAttachmentListResponse(records),
      PROJECT_ATTACHMENT_MESSAGES.LIST_RETRIEVED,
      200,
      {
        currentPage: query.page,
        perPage: query.perPage,
        totalItems: total,
        totalPages,
      },
    );
  });

  getById = asyncHandler(async (c) => {
    const param = getValidatedParams<UuidParamDto>(c);
    const record = await this.service.getProjectAttachmentById(param.id);

    return new ApiResponse(
      toProjectAttachmentResponse(record),
      PROJECT_ATTACHMENT_MESSAGES.RETRIEVED,
      200,
    );
  });

  content = asyncHandler(async (c) => {
    const { id } = getValidatedParams<UuidParamDto>(c);
    const { disposition } = getValidatedQuery<ProjectAttachmentContentQueryDto>(c);
    return new DownloadResponse(await this.service.downloadProjectAttachment(id, disposition));
  });

  link = asyncHandler(async (c) => {
    const { id } = getValidatedParams<UuidParamDto>(c);
    const { disposition } = getValidatedQuery<ProjectAttachmentContentQueryDto>(c);
    const link = await this.service.linkProjectAttachment(id, disposition);

    return new ApiResponse(link, PROJECT_ATTACHMENT_MESSAGES.LINK_CREATED, 200);
  });

  remove = asyncHandler(async (c) => {
    const param = getValidatedParams<UuidParamDto>(c);
    await this.service.deleteProjectAttachment(param.id);

    return new ApiResponse(null, PROJECT_ATTACHMENT_MESSAGES.DELETED, 200);
  });

  restore = asyncHandler(async (c) => {
    const param = getValidatedParams<UuidParamDto>(c);
    const restored = await this.service.restoreProjectAttachment(param.id);

    return new ApiResponse(
      toProjectAttachmentResponse(restored),
      PROJECT_ATTACHMENT_MESSAGES.RESTORED,
      200,
    );
  });
}

export const projectAttachmentsController = new ProjectAttachmentsController();
