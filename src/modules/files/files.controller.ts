import { asyncHandler, getValidatedQuery } from '../../core/middlewares';
import { ApiResponse } from '../../core/response';
import type { UploadFileQueryDto } from './files.dto';
import { FILES_MESSAGES } from './files.messages';
import { filesService, type FilesService } from './files.service';
import { toFileResponse } from './files.transformer';

export class FilesController {
  constructor(private readonly service: FilesService = filesService) {}

  upload = asyncHandler(async (c) => {
    const { fileName } = getValidatedQuery<UploadFileQueryDto>(c);
    const { body, signal } = c.req.raw;
    const file = await this.service.upload(fileName, body, signal);

    return new ApiResponse(toFileResponse(file), FILES_MESSAGES.UPLOADED, 201);
  });
}

export const filesController = new FilesController();
