import { afterAll, describe, expect, it } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeFileStorage, FOREIGN_KEYS } from '../../../../test/helpers/file-storage-contract';
import { DiskStorage, ROOT_MARK } from './disk-storage';
import { newStorageKey } from './storage-key';

const base = mkdtempSync(join(tmpdir(), 'disk-storage-'));
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** Every file below a folder. */
const filesIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

describeFileStorage('DiskStorage', () => new DiskStorage(join(base, 'contract')));

describe('DiskStorage', () => {
  const source = join(base, 'source.txt');
  writeFileSync(source, 'content');

  it('creates its folder, for the user of the server only', async () => {
    const root = join(base, 'new/folder');
    await new DiskStorage(root).verify();
    expect(statSync(root).mode & 0o777).toBe(0o700);
    // The check leaves nothing but the mark that the server stores here.
    expect(filesIn(root)).toEqual([join(root, ROOT_MARK)]);
    expect(statSync(join(root, ROOT_MARK)).mode & 0o777).toBe(0o600);
  });

  it('checkInUse() refuses a folder the server never stored in, and creates nothing', async () => {
    const root = join(base, 'not-the-volume');
    const storage = new DiskStorage(root);
    await expect(storage.checkInUse()).rejects.toThrow(`has no ${ROOT_MARK}`);
    expect(existsSync(root)).toBe(false);
    await storage.verify();
    await storage.checkInUse();
  });

  it('never writes or deletes outside its folder', async () => {
    const root = join(base, 'jail/inner');
    const storage = new DiskStorage(root);
    await storage.verify();
    const secret = join(base, 'jail/secret');
    writeFileSync(secret, 'mine');
    for (const key of ['../secret', ...FOREIGN_KEYS]) {
      await storage.save(key, source, 'text/plain').catch(() => undefined);
      await storage.delete(key).catch(() => undefined);
    }
    expect(filesIn(join(base, 'jail')).sort()).toEqual([join(root, ROOT_MARK), secret].sort());
  });

  it('a copy that breaks off leaves neither the file nor a part of it', async () => {
    const root = join(base, 'broken');
    const storage = new DiskStorage(root);
    const key = newStorageKey();
    // The final name is taken by a folder with something in it: the last step, the rename, fails.
    mkdirSync(join(root, key, 'in-the-way'), { recursive: true });
    expect(await storage.save(key, source, 'text/plain').catch(() => 'refused')).toBe('refused');
    expect(filesIn(root)).toEqual([]);
    expect(existsSync(source)).toBe(true);
  });

  it('delete() also takes the part a killed server left, and no other content', async () => {
    const root = join(base, 'killed');
    const storage = new DiskStorage(root);
    const [key, other] = [newStorageKey(), newStorageKey()];
    await storage.save(other, source, 'text/plain');
    writeFileSync(join(root, `${key}.part`), 'conte');
    writeFileSync(join(root, `${other}.part`), 'conte');
    expect(await storage.open(key)).toBeUndefined();
    await storage.delete(key);
    expect(filesIn(root).sort()).toEqual([join(root, other), join(root, `${other}.part`)]);
  });

  it('stores a read-only source, readable for the user of the server only', async () => {
    const root = join(base, 'modes');
    const readOnly = join(base, 'read-only.txt');
    writeFileSync(readOnly, 'content', { mode: 0o444 });
    const key = newStorageKey();
    await new DiskStorage(root).save(key, readOnly, 'text/plain');
    expect(statSync(join(root, key)).mode & 0o777).toBe(0o600);
  });

  it('a folder that cannot be synced: the failed save leaves nothing behind', async () => {
    if (process.getuid?.() === 0 || process.platform === 'win32') return; // root reads everything
    const root = join(base, 'no-sync');
    const storage = new DiskStorage(root);
    const key = newStorageKey();
    const month = join(root, key, '..');
    mkdirSync(month, { recursive: true });
    chmodSync(month, 0o300);
    const result = await storage.save(key, source, 'text/plain').catch(() => 'refused');
    chmodSync(month, 0o700);
    expect(result).toBe('refused');
    expect(filesIn(root)).toEqual([]);
  });

  it('an unreadable folder is a 503, not "no such file"', async () => {
    const root = join(base, 'a-file');
    writeFileSync(root, '');
    const error: unknown = await new DiskStorage(root)
      .open(newStorageKey())
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ statusCode: 503 });
  });

  it('verify() names a folder it cannot write', async () => {
    const root = join(base, 'read-only');
    mkdirSync(root);
    chmodSync(root, 0o500);
    const reason = await new DiskStorage(root).verify().then(
      () => 'writable',
      (error: unknown) => (error as { code?: string }).code,
    );
    // Root may write everywhere (a container that runs the tests as root).
    expect(reason).toBe(process.getuid?.() === 0 ? 'writable' : 'EACCES');
    chmodSync(root, 0o700);
  });
});
