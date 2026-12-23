import type { LocalizedMessage } from '../i18n/translate';
import { ERROR_CATALOG, type ErrorCodeEntry } from './error-catalog';
import { APP_ERROR_CODES, toErrorCode, type DefinedErrorCode, type ErrorType } from './error-codes';

/**
 * The error types a project may define codes for, with the status their class sends. Not here:
 * `EXTERNAL_SERVICE_ERROR` (the failure kind picks the code) and `INTERNAL_SERVER_ERROR` (nothing
 * about a 500 is told to the client).
 */
export const DEFINABLE_ERROR_STATUS = {
  VALIDATION_ERROR: 400,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  TOO_MANY_REQUESTS: 429,
  SERVICE_UNAVAILABLE: 503,
} as const satisfies Partial<Record<ErrorType, number>>;

export interface ErrorCodeDefinition {
  /** Which class throws it (`CONFLICT` → `ConflictError`); the HTTP status follows from it. */
  type: keyof typeof DEFINABLE_ERROR_STATUS;
  /** What the code means for an integrator (generated API contract, `docs/api/README.md`). */
  meaning: LocalizedMessage;
}

export interface ErrorRegistry {
  /** Adds codes and returns them by key; throws for a malformed key or a code that exists. */
  define: <K extends string>(
    definitions: Readonly<Record<K, ErrorCodeDefinition>>,
  ) => { readonly [P in K]: DefinedErrorCode<P> };
  /** Status, type and meaning of a code; `undefined` when nobody defined it. */
  entryOf: (code: string) => ErrorCodeEntry | undefined;
  /** Every code: the platform's in their own order, then the defined ones sorted by code. */
  codes: () => readonly string[];
}

const ERROR_KEY = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;

/** The platform's codes (`ERROR_CATALOG`) plus the ones defined on it. */
export const createErrorRegistry = (): ErrorRegistry => {
  const platform: ReadonlyMap<string, ErrorCodeEntry> = new Map(
    Object.values(APP_ERROR_CODES).map((code) => [code, ERROR_CATALOG[code]]),
  );
  const defined = new Map<string, ErrorCodeEntry>();

  return {
    define: <K extends string>(
      definitions: Readonly<Record<K, ErrorCodeDefinition>>,
    ): { readonly [P in K]: DefinedErrorCode<P> } => {
      const added = Object.entries<ErrorCodeDefinition>(definitions).map(
        ([key, { type, meaning }]) => {
          if (!ERROR_KEY.test(key)) {
            throw new Error(`Error code key "${key}" must be UPPER_SNAKE_CASE`);
          }
          const code = toErrorCode(key);
          if (platform.has(code) || defined.has(code)) {
            throw new Error(`Error code ${code} is already defined`);
          }
          return { key, code, entry: { status: DEFINABLE_ERROR_STATUS[type], type, meaning } };
        },
      );
      // Only after every key was checked: a refused definition leaves nothing behind.
      for (const { code, entry } of added) defined.set(code, entry);
      return Object.fromEntries(added.map(({ key, code }) => [key, code])) as {
        readonly [P in K]: DefinedErrorCode<P>;
      };
    },
    entryOf: (code) => platform.get(code) ?? defined.get(code),
    codes: () => [...platform.keys(), ...[...defined.keys()].sort()],
  };
};

/** The registry of the running application: what the error handler and the API contract read. */
export const errorRegistry = createErrorRegistry();

/**
 * Error codes of a module (`<module>.errors.ts`), next to the platform's `APP_ERROR_CODES` (D101):
 *
 *   export const ORDER_ERRORS = defineErrorCodes({
 *     ORDER_ALREADY_SHIPPED: { type: 'CONFLICT', meaning: { id: '…', en: '…' } },
 *   });
 *   throw new ConflictError(ORDER_MESSAGES.SHIPPED, { code: ORDER_ERRORS.ORDER_ALREADY_SHIPPED });
 *
 * The code is `ERR_<KEY>`. Defining is registering: importing the file is enough, and a route can
 * only name a code whose file it imports.
 */
export const defineErrorCodes: ErrorRegistry['define'] = errorRegistry.define;
