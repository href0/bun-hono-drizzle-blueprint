import { describe, expect, it } from 'bun:test';
import { ServiceUnavailableError } from '../../core/errors';
import { parseInstant } from '../../utils/datetime.util';
import { countUnusedFiles, purgeUnusedFiles } from './purge-files';
import type { UnusedFilesRepository } from './unused-files.repository';

const now = parseInstant('2026-12-29T12:00:00Z');

/** `total` unused files in memory, in the order of their ids; what `remove` does with one is `each`. */
const repositoryOf = (total: number, each: (id: string) => boolean = () => true) => {
  const left = Array.from({ length: total }, (_, index) => String(index).padStart(5, '0'));
  const asked: string[] = [];
  const repository = {
    count: (before: unknown) => {
      asked.push(String(before));
      return Promise.resolve(left.length);
    },
    findIds: (before: unknown, limit: number, after = '') => {
      asked.push(String(before));
      return Promise.resolve(left.filter((id) => id > after).slice(0, limit));
    },
    remove: async (id: string, _before: unknown, removeContent: (key: string) => Promise<void>) => {
      if (!each(id)) return false;
      await removeContent(`key-${id}`);
      left.splice(left.indexOf(id), 1);
      return true;
    },
  } as unknown as UnusedFilesRepository;
  return { repository, left, asked };
};

describe('purgeUnusedFiles (D139)', () => {
  it('deletes every one with its content, more than fit in one batch', async () => {
    const { repository, left, asked } = repositoryOf(250);
    const contents: string[] = [];
    const storage = { delete: async (key: string) => void contents.push(key) };
    expect(await countUnusedFiles(24, { repository, now })).toBe(250);
    expect(await purgeUnusedFiles(storage, 24, { repository, now })).toBe(250);
    expect(left).toEqual([]);
    expect(new Set(contents).size).toBe(250);
    expect(new Set(asked)).toEqual(new Set(['2026-12-28T12:00:00Z']));
  });

  it('does not count one that a record took meanwhile', async () => {
    const { repository } = repositoryOf(5, (id) => id !== '00002');
    const storage = { delete: () => Promise.resolve() };
    expect(await purgeUnusedFiles(storage, 24, { repository, now })).toBe(4);
  });

  it('one that cannot be deleted stops no other, and fails the run at its end', async () => {
    const { repository, left } = repositoryOf(250);
    const reason = new Error('locked');
    const storage = {
      delete: (key: string) => (key === 'key-00007' ? Promise.reject(reason) : Promise.resolve()),
    };
    const failure: unknown = await purgeUnusedFiles(storage, 24, { repository, now }).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({
      message: expect.stringContaining('Deleted 249 unused file(s), but 1 could not') as string,
      cause: reason,
    });
    expect(left).toEqual(['00007']);
  });

  it('a storage that is down is not asked for every file', async () => {
    const { repository, left } = repositoryOf(250);
    let asked = 0;
    const storage = {
      delete: () => {
        asked += 1;
        return Promise.reject(new ServiceUnavailableError());
      },
    };
    await expect(purgeUnusedFiles(storage, 24, { repository, now })).rejects.toThrow('Deleted 0');
    expect(asked).toBe(3);
    expect(left).toHaveLength(250);
  });

  it('files that always fail for their own reason stop no later run at the oldest ones', async () => {
    const stuck = new Set(['00000', '00001', '00002', '00003']);
    const { repository, left } = repositoryOf(250, (id) => {
      if (stuck.has(id)) throw new Error('violates foreign key constraint');
      return true;
    });
    const storage = { delete: () => Promise.resolve() };
    await expect(purgeUnusedFiles(storage, 24, { repository, now })).rejects.toThrow(
      'Deleted 246 unused file(s), but 4 could not',
    );
    expect(left).toEqual([...stuck]);
  });

  it('a storage that recovers between files starts the count again', async () => {
    const { repository, left } = repositoryOf(10);
    const refused = new Set(['key-00000', 'key-00001', 'key-00003', 'key-00004']);
    const storage = {
      delete: (key: string) =>
        refused.has(key) ? Promise.reject(new ServiceUnavailableError()) : Promise.resolve(),
    };
    await expect(purgeUnusedFiles(storage, 24, { repository, now })).rejects.toThrow(
      'Deleted 6 unused file(s), but 4 could not',
    );
    expect(left).toEqual(['00000', '00001', '00003', '00004']);
  });

  it('refuses an age that would take the uploads of this moment', async () => {
    const { repository, asked } = repositoryOf(1);
    const storage = { delete: () => Promise.resolve() };
    for (const hours of [0, -1, 1.5, Number.NaN]) {
      await expect(purgeUnusedFiles(storage, hours, { repository, now })).rejects.toThrow('≥ 1');
      await expect(countUnusedFiles(hours, { repository, now })).rejects.toThrow('≥ 1');
    }
    expect(asked).toEqual([]);
  });
});
