import type { ProjectAttachment, StoredFile } from '../../../database/schema';
import type { ProjectAttachmentResponse } from './project-attachments.dto';

interface AttachmentWithFile {
  attachment: ProjectAttachment;
  file: StoredFile;
}

export const toProjectAttachmentResponse = ({
  attachment,
  file,
}: AttachmentWithFile): ProjectAttachmentResponse => ({
  id: attachment.id,
  projectId: attachment.projectId,
  fileId: file.id,
  originalName: file.originalName,
  contentType: file.contentType,
  sizeBytes: file.sizeBytes,
  createdAt: attachment.createdAt,
});

export const toProjectAttachmentListResponse = (
  records: AttachmentWithFile[],
): ProjectAttachmentResponse[] => records.map(toProjectAttachmentResponse);
