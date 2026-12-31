import { afterAll, beforeAll } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Where `tmpdir()` looks first: on Linux and macOS, and on Windows. */
const VARIABLES = ['TMPDIR', 'TEMP'] as const;

/**
 * Gives the tests of the calling file or `describe` a temporary folder of their own, and returns
 * what is in it: the uploads of the moment. In the shared folder a test would also count those of
 * every other test run on the machine, and `bun run acceptance` starts four side by side.
 */
export const ownUploadFolder = (): (() => string[]) => {
  const before = VARIABLES.map((name) => [name, process.env[name]] as const);
  let folder = '';

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'own-uploads-'));
    for (const name of VARIABLES) process.env[name] = folder;
  });
  afterAll(() => {
    for (const [name, value] of before) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- a variable that was not set must not become the text "undefined"
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(folder, { recursive: true, force: true });
  });
  return () => readdirSync(folder);
};
