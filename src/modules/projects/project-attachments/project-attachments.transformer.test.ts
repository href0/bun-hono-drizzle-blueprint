import { describe, expect, it } from 'bun:test';
import { Temporal } from 'temporal-polyfill';
import type { ProjectAttachment, StoredFile } from '../../../database/schema';
import { projectAttachmentResponseSchema } from './project-attachments.dto';
import {
  toProjectAttachmentListResponse,
  toProjectAttachmentResponse,
} from './project-attachments.transformer';

const AT = Temporal.Instant.from('2026-12-27T03:00:00Z');
const file: StoredFile = {
  id: '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9b',
  storageKey: '2026/12/0192f1d0-7c2e-7a51-9b3e-000000000001',
  originalName: 'laporan.pdf',
  contentType: 'application/pdf',
  sizeBytes: 7,
  sha256: 'a'.repeat(64),
  storedAt: AT,
  attachedAt: null,
  ownerId: '0192f1d0-0000-7000-8000-00000000a11c',
  createdAt: AT,
  updatedAt: AT,
  createdBy: 'system',
  updatedBy: 'system',
  deletedAt: null,
};
const attachment: ProjectAttachment = {
  id: '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e',
  projectId: '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9a',
  fileId: file.id,
  createdAt: AT,
  updatedAt: AT,
  createdBy: 'system',
  updatedBy: 'system',
  deletedAt: null,
};

describe('toProjectAttachmentResponse', () => {
  it('exposes exactly the response fields: no storage key, no owner', () => {
    const response = toProjectAttachmentResponse({ attachment, file });
    expect(Object.keys(response).sort()).toEqual(
      Object.keys(projectAttachmentResponseSchema.shape).sort(),
    );
    expect(response).toMatchObject({ id: attachment.id, fileId: file.id });
    expect(JSON.stringify(response)).not.toContain(file.storageKey);
  });

  it('maps a list', () => {
    expect(
      toProjectAttachmentListResponse([
        { attachment, file },
        { attachment, file },
      ]),
    ).toHaveLength(2);
  });
});
