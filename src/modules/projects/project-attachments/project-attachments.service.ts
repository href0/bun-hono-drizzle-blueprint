import { NotFoundError } from '../../../core/errors';
import { attachError, fileStorage, type FileLink, type FileStorage } from '../../../core/files';
import type { Disposition, Download } from '../../../core/response';
import { filesRepository, type FilesRepository } from '../../../database/files/files.repository';
import type { ProjectAttachment } from '../../../database/schema';
import { Transactional } from '../../../database/transactional.decorator';
import type {
  CreateProjectAttachmentDto,
  ProjectAttachmentListQueryDto,
} from './project-attachments.dto';
import { projectAttachmentNotFoundMessage } from './project-attachments.messages';
import {
  projectAttachmentsRepository,
  type AttachmentWithFile,
  type ProjectAttachmentsRepository,
} from './project-attachments.repository';

export class ProjectAttachmentsService {
  constructor(
    private readonly repository: ProjectAttachmentsRepository = projectAttachmentsRepository,
    private readonly files: FilesRepository = filesRepository,
    private readonly storage: FileStorage = fileStorage,
  ) {}

  /** Takes the file and adds the attachment together: a project that is a 404 leaves the file free. */
  @Transactional()
  async createProjectAttachment(
    projectId: string,
    { fileId }: CreateProjectAttachmentDto,
  ): Promise<AttachmentWithFile> {
    const taken = await this.files.attach(fileId);
    if ('refused' in taken) throw attachError(fileId, taken.refused);
    const attachment = await this.repository.createForParent(projectId, { fileId });
    return { attachment, file: taken.file };
  }

  async listProjectAttachments(
    projectId: string,
    query: ProjectAttachmentListQueryDto,
  ): Promise<{ records: AttachmentWithFile[]; total: number }> {
    const { rows, total } = await this.repository.findProjectAttachmentList(projectId, query);
    return { records: await this.repository.withFiles(rows), total };
  }

  async getProjectAttachmentById(id: string): Promise<AttachmentWithFile> {
    return this.withFile(id, await this.repository.findById(id));
  }

  /** Whoever may read the attachment may read its file (D131): the row is read first, always. */
  async downloadProjectAttachment(id: string, disposition: Disposition): Promise<Download> {
    const { file } = await this.getProjectAttachmentById(id);
    return this.storage.download(file, disposition);
  }

  async linkProjectAttachment(id: string, disposition: Disposition): Promise<FileLink> {
    const { file } = await this.getProjectAttachmentById(id);
    return this.storage.link(file, disposition);
  }

  /** The file stays attached: a deleted attachment can be restored. */
  async deleteProjectAttachment(id: string): Promise<void> {
    const deleted = await this.repository.softDeleteById(id);
    if (!deleted) throw new NotFoundError(projectAttachmentNotFoundMessage(id));
  }

  async restoreProjectAttachment(id: string): Promise<AttachmentWithFile> {
    return this.withFile(id, await this.repository.restoreById(id));
  }

  private async withFile(
    id: string,
    attachment: ProjectAttachment | null,
  ): Promise<AttachmentWithFile> {
    const found = (await this.repository.withFiles(attachment ? [attachment] : [])).at(0);
    if (!found) throw new NotFoundError(projectAttachmentNotFoundMessage(id));
    return found;
  }
}

export const projectAttachmentsService = new ProjectAttachmentsService();
