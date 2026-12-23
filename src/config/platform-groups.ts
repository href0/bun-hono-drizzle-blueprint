/**
 * The configuration groups of the platform, not yet checked: a barrel that hands them out calls
 * `configLoader.assertValid()` after its last group. Only `platform.ts` and the project's barrel
 * (`index.ts`) import this file.
 */
export * from './app.config';
export * from './auth.config';
export { hostTimeZone } from './env-source';
export * from './database.config';
export * from './http.config';
export * from './redis.config';
export { builtInMessage } from './validation-messages';
