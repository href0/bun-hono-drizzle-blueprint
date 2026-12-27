import { configLoader } from './load-config';

/**
 * Configuration of the files feature as `src/core/files` sees it (D103, D128): only an application
 * that uses the feature imports this file. The project's barrel (`index.ts`) exports the group too,
 * which puts its errors in the one report (D88).
 */
export * from './files.config';

configLoader.assertValid();
