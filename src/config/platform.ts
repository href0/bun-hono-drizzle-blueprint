import { configLoader } from './load-config';

/**
 * Configuration as `src/core`, `src/database` and the platform's modules see it: the groups of the
 * platform, never those of the project (D102). It refuses an invalid configuration by itself, so
 * the platform is safe whatever is imported first. The application imports the project's barrel
 * (`index.ts`) before anything else, which reports the errors of both together.
 */
export * from './platform-groups';

configLoader.assertValid();
