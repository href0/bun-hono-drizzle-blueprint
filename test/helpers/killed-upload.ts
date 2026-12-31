import { open } from 'node:fs/promises';
import { fileStorage } from '../../src/core/files';
import { FilesService } from '../../src/modules/files/files.service';
import { runProcess } from './integration';
import { inPieces, samplePdf } from './sample-files';
import { asUser } from './signed-in';

/**
 * `during`: the whole content is copied and has not got its name yet. `after`: the content is stored,
 * its row does not say so yet.
 */
type Moment = 'during' | 'after';

/**
 * An upload of `owner` into the storage folder `path`, on a server that is killed (SIGKILL, as when
 * the memory is full) at one of the worst moments of the save (D140). For the integration suite;
 * this file runs itself in a process of its own.
 */
export const killedUpload = (owner: string, path: string, moment: Moment) =>
  runProcess(['bun', import.meta.path, owner, moment], {
    FILES_STORAGE: 'disk',
    FILES_DISK_PATH: path,
  });

const die = (): void => {
  process.kill(process.pid, 'SIGKILL');
};

/** The first thing `DiskStorage` syncs is the finished copy, just before it gets its name. */
const dieAtFirstSync = async (): Promise<void> => {
  const handle = await open(import.meta.path);
  const everyHandle = Object.getPrototypeOf(handle) as { sync: () => Promise<void> };
  await handle.close();
  everyHandle.sync = () => {
    die();
    return Promise.resolve();
  };
};

const dieAfterSave = (): void => {
  const save = fileStorage.save.bind(fileStorage);
  fileStorage.save = async (...args) => {
    await save(...args);
    die();
  };
};

if (import.meta.main) {
  const [owner = '', moment] = process.argv.slice(2);
  if (moment === 'during') await dieAtFirstSync();
  else dieAfterSave();
  await asUser(owner, () => new FilesService().upload('killed.pdf', inPieces(samplePdf())));
}
