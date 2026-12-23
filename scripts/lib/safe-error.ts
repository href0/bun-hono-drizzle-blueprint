import { serializeError } from '../../src/core/logger/error-serializer';

/**
 * What a script that opens the database prints for an unexpected error: message and frames, causes
 * included, without query values (D86). Never let such an error go uncaught — Bun prints a failed
 * query with its parameters, e.g. an email and a password hash.
 */
export const safeErrorReport = (error: unknown): string =>
  error instanceof Error ? (serializeError(error) as { stack: string }).stack : String(error);
