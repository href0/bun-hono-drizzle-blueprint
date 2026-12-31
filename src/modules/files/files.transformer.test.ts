import { describe, expect, it } from 'bun:test';
import { Temporal } from 'temporal-polyfill';
import type { StoredFile } from '../../database/schema';
import { fileResponseSchema } from './files.dto';
import { toFileResponse } from './files.transformer';

const AT = Temporal.Instant.from('2026-12-27T03:00:00Z');
const file: StoredFile = {
  id: '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e',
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

describe('toFileResponse', () => {
  it('exposes exactly the response fields: no storage key, no owner', () => {
    const response = toFileResponse(file);
    expect(Object.keys(response).sort()).toEqual(Object.keys(fileResponseSchema.shape).sort());
    expect(JSON.stringify(response)).not.toContain(file.storageKey);
  });
});
