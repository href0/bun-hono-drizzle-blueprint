import { configLoader } from './load-config';

/**
 * Configuration of the partner gateway as `src/core/partner` sees it (D103): only an application
 * that uses the gateway imports this file, so nobody else is asked for its keys. The project's
 * barrel (`index.ts`) exports the group too, which puts its errors in the one report (D88).
 */
export * from './partner.config';

configLoader.assertValid();
