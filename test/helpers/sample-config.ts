/**
 * The configuration barrel of a project, as `src/config/index.ts` will be once the platform is a
 * package: the platform's groups, the project's own, then one check of both (D102). Run by
 * `test/extension-points.test.ts` in a process of its own.
 */
import { z } from 'zod';
import { configLoader } from '../../src/config/load-config';
import { parseEnv } from '../../src/config/parse-env';

export * from '../../src/config/platform-groups';

const parcelSchema = z.object({ PARCEL_LIMIT: z.coerce.number().int().positive().default(10) });
export const parcelConfig = configLoader.load((source) => parseEnv('parcel', parcelSchema, source));

configLoader.assertValid();
