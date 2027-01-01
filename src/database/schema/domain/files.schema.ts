import { sql } from 'drizzle-orm';
import { bigint, char, check, index, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import {
  auditColumns,
  instant,
  parentReference,
  softDelete,
  timestamps,
  uuidPrimaryKey,
} from '../columns';
import { appTable } from '../schemas';
import { users } from './users.schema';

/**
 * What the application knows about a stored file; its content is in the storage under
 * `storage_key` (D129). A row is one content that never changes: a new content is a new row. It is
 * written before the content (D140), so a row leads to whatever is stored, on disk also to a part
 * of it (on S3 the lifecycle rule of the bucket removes parts, docs/deployment.md §2).
 */
export const files = appTable(
  'files',
  {
    id: uuidPrimaryKey(),
    /**
     * Made by the application (`newStorageKey()`), never in a response body. A signed link carries
     * it readably, which is harmless: without its signature it opens nothing.
     */
    storageKey: varchar('storage_key', { length: 255 }).notNull(),
    /** The name the client gave it: only shown, never a path. */
    originalName: varchar('original_name', { length: 255 }).notNull(),
    /** What the content was found to be, not what the client called it. */
    contentType: varchar('content_type', { length: 100 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** Of the stored content, in lowercase hex. */
    sha256: char('sha256', { length: 64 }).notNull(),
    /**
     * When the content was completely in the storage (D140); null = the upload is still running or
     * broke off, or `files:purge` is deleting it: nobody sees the row, and `files:purge` deletes it
     * with what there is of its content (on S3 the parts of a large one go by the bucket's rule).
     */
    storedAt: instant('stored_at'),
    /** When a record took the file as its own (D131); null = an upload nobody uses yet. */
    attachedAt: instant('attached_at'),
    ...timestamps(),
    ...auditColumns(),
    ...softDelete(),
    /** Who uploaded it: filled by the repository, never by the client. */
    ownerId: parentReference('owner_id', () => users.id),
  },
  (table) => [
    index('files_owner_idx').on(table.ownerId),
    uniqueIndex('files_storage_key_uq').on(table.storageKey),
    check('files_size_bytes_check', sql`${sql.identifier('size_bytes')} >= 0`),
  ],
);

export type StoredFile = typeof files.$inferSelect;
export type NewStoredFile = typeof files.$inferInsert;
