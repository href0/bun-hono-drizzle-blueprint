import { chmod, copyFile, mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Temporal } from 'temporal-polyfill';
import { fileLinkPath, type LinkTarget } from './file-link';
import { FileStorage, type StoredContent } from './file-storage';

/** Only the user that runs the server may look into the folders it creates. */
const PRIVATE_FOLDER = 0o700;

const PRIVATE_FILE = 0o600;

/** Writes to the disk itself what the system still holds in memory: a file, or the names in a folder. */
const syncToDisk = async (path: string, flags: 'r' | 'r+'): Promise<void> => {
  const handle = await open(path, flags);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
};

/** Windows cannot sync a folder. */
const syncFolder = async (path: string): Promise<void> => {
  if (process.platform !== 'win32') await syncToDisk(path, 'r');
};

/**
 * The copy while it is written, next to the target: a rename is all or nothing only inside one file
 * system. One name per key, so that `remove()` finds what a server that was killed left behind; a
 * key is stored once, and never has a dot.
 */
const partialOf = (target: string): string => `${target}.part`;

const isMissing = (error: unknown): boolean => (error as { code?: string }).code === 'ENOENT';

/**
 * Written by `verify()`, which the server runs at start: a folder without it was never the one the
 * server stored in. `files:purge` in a container without the volume would otherwise find an empty
 * folder, delete the rows and leave their contents on the volume, where nothing finds them again.
 */
export const ROOT_MARK = '.files-root';

/**
 * A folder of this machine: local development, and production with one server and a volume
 * (docs/deployment.md). With several servers each would see only its own files.
 */
export class DiskStorage extends FileStorage {
  readonly kind = 'disk';

  constructor(private readonly root: string) {
    super();
  }

  protected async write(key: string, sourcePath: string): Promise<void> {
    const target = join(this.root, key);
    await mkdir(dirname(target), { recursive: true, mode: PRIVATE_FOLDER });
    const partial = partialOf(target);
    try {
      await copyFile(sourcePath, partial);
      // The copy has the mode of the source, which may be read-only.
      await chmod(partial, PRIVATE_FILE);
      // On the disk before its row can say that it is stored: the content, then its name.
      await syncToDisk(partial, 'r+');
      await rename(partial, target);
    } catch (err: unknown) {
      await rm(partial, { force: true });
      throw err;
    }
    try {
      await this.syncFolders(key);
    } catch (err: unknown) {
      await rm(target, { force: true });
      throw err;
    }
  }

  /** The folders of `key` up to the root: each of them may be new. */
  private async syncFolders(key: string): Promise<void> {
    const folders = key.split('/').map((_, depth, parts) => parts.slice(0, depth));
    for (const parts of folders.reverse()) await syncFolder(join(this.root, ...parts));
  }

  protected async read(key: string): Promise<StoredContent | undefined> {
    const path = join(this.root, key);
    try {
      const { size } = await stat(path);
      return { size, stream: () => Bun.file(path).stream() };
    } catch (err: unknown) {
      if (isMissing(err)) return undefined;
      throw err;
    }
  }

  protected async remove(key: string): Promise<void> {
    const target = join(this.root, key);
    // The copy first: a save that is still running then fails, or has its content removed here.
    await rm(partialOf(target), { force: true });
    await rm(target, { force: true });
  }

  /** The application answers its own links: nothing else can read the folder. */
  protected sign(target: LinkTarget, { expiresAt }: { expiresAt: Temporal.Instant }): string {
    return fileLinkPath(target, expiresAt);
  }

  async verify(): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: PRIVATE_FOLDER });
    const probe = join(this.root, `.write-check-${crypto.randomUUID()}`);
    await writeFile(probe, '');
    await rm(probe, { force: true });
    await writeFile(join(this.root, ROOT_MARK), 'Files of the application are stored here.\n', {
      mode: PRIVATE_FILE,
    });
    // Some shared file systems refuse this, and every save() needs it.
    await syncFolder(this.root);
  }

  async checkInUse(): Promise<void> {
    try {
      await stat(join(this.root, ROOT_MARK));
    } catch (err: unknown) {
      if (!isMissing(err)) throw err;
      throw new Error(
        `${this.root} has no ${ROOT_MARK}, so the server never stored files there. Mount the volume of the server (docs/deployment.md §2), or start the server once.`,
      );
    }
  }
}
