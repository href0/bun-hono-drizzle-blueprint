import { inArray, type SQL } from 'drizzle-orm';
import { InternalServerError } from '../../../core/errors';
import {
  DependentRepository,
  defaultTxHost,
  instantRange,
  type ListColumns,
  type TransactionHost,
} from '../../../database';
import {
  files,
  projectAttachments,
  projects,
  type ProjectAttachment,
  type StoredFile,
} from '../../../database/schema';
import { ownedProjects } from '../projects.repository';
import type {
  ProjectAttachmentListQueryDto,
  ProjectAttachmentSortField,
} from './project-attachments.dto';

export interface AttachmentWithFile {
  attachment: ProjectAttachment;
  file: StoredFile;
}

/** The list's allowlist (D41): sortable fields → columns. */
const PROJECT_ATTACHMENT_LIST_COLUMNS: ListColumns<ProjectAttachmentSortField> = {
  sort: { createdAt: projectAttachments.createdAt },
};

/** Attachments of a project the signed-in user owns, like the project's tasks. */
export class ProjectAttachmentsRepository extends DependentRepository<
  typeof projectAttachments,
  typeof projects
> {
  constructor(txHost: TransactionHost = defaultTxHost) {
    super(projectAttachments, projects, projectAttachments.projectId, txHost);
  }

  protected override parentScope(): SQL {
    return ownedProjects();
  }

  /** A page of the project's live rows matching the list query, and the total. */
  async findProjectAttachmentList(
    projectId: string,
    query: ProjectAttachmentListQueryDto,
  ): Promise<{ rows: ProjectAttachment[]; total: number }> {
    return this.findListForParent(
      projectId,
      query,
      PROJECT_ATTACHMENT_LIST_COLUMNS,
      instantRange(projectAttachments.createdAt, query.createdFrom, query.createdTo),
    );
  }

  /**
   * The files of attachments this repository returned, in one query. Not through
   * `FilesRepository`, which sees the uploads of the signed-in user only: who may read an attached
   * file follows from the project (D131), so pass rows read above and nothing else.
   * Without a filter on `deleted_at`: nothing deletes a file while a record uses it, and one that
   * was hidden here would turn the whole list into a 500.
   */
  async withFiles(attachments: readonly ProjectAttachment[]): Promise<AttachmentWithFile[]> {
    if (attachments.length === 0) return [];
    const rows = await this.txHost.tx
      .select()
      .from(files)
      .where(
        inArray(
          files.id,
          attachments.map(({ fileId }) => fileId),
        ),
      );
    const byId = new Map(rows.map((file) => [file.id, file]));
    return attachments.map((attachment) => {
      const file = byId.get(attachment.fileId);
      if (!file) throw new InternalServerError(`attachment ${attachment.id} has no file`);
      return { attachment, file };
    });
  }
}

export const projectAttachmentsRepository = new ProjectAttachmentsRepository();
