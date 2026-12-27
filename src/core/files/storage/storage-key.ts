import { nowInstant } from '../../../utils/datetime.util';
import { InternalServerError } from '../../errors';

/** Lowercase letters, digits and dashes between slashes: no dot, so no way out of the folder. */
const STORAGE_KEY = /^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/;

/** As long as the column that holds it (`files.storage_key`). */
const MAX_LENGTH = 255;

/**
 * Where a new file is kept, `2026/12/<uuid>`: made by the application, never from the name a client
 * sent. The same key works in every storage, so contents can be copied from one to another. By
 * month, because a folder with every file of the application is slow to list and to back up.
 */
export const newStorageKey = (): string => {
  const [year, month] = nowInstant().toString().split('-');
  return `${year}/${month}/${crypto.randomUUID()}`;
};

/** Refuses anything `newStorageKey()` could not have made: such a key is a bug, not a request. */
export const assertStorageKey = (key: string): string => {
  if (key.length > MAX_LENGTH || !STORAGE_KEY.test(key)) {
    throw new InternalServerError('Not a storage key: use newStorageKey(), never a name sent in');
  }
  return key;
};
