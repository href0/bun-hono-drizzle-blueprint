/**
 * The error contract of the platform (`error.type` and `error.code` in responses). `ERR_*` literals
 * anywhere else in `src/` are rejected by ESLint. The codes of a module are not added here: it
 * defines them in its `<module>.errors.ts` (`defineErrorCodes()`, error-registry.ts, D101).
 */
export const ERROR_TYPES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  BAD_REQUEST: 'BAD_REQUEST',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  EXTERNAL_SERVICE_ERROR: 'EXTERNAL_SERVICE_ERROR',
  INTERNAL_SERVER_ERROR: 'INTERNAL_SERVER_ERROR',
} as const;

export type ErrorType = (typeof ERROR_TYPES)[keyof typeof ERROR_TYPES];

export const APP_ERROR_CODES = {
  INVALID_INPUT: 'ERR_INVALID_INPUT',
  INVALID_JSON: 'ERR_INVALID_JSON',
  NON_SNAKE_CASE_KEY: 'ERR_NON_SNAKE_CASE_KEY',
  BAD_REQUEST: 'ERR_BAD_REQUEST',
  UNAUTHORIZED: 'ERR_UNAUTHORIZED',
  AUTH_TOKEN_EXPIRED: 'ERR_AUTH_TOKEN_EXPIRED',
  AUTH_TOKEN_INVALID: 'ERR_AUTH_TOKEN_INVALID',
  AUTH_INVALID_CREDENTIALS: 'ERR_AUTH_INVALID_CREDENTIALS',
  AUTH_REFRESH_INVALID: 'ERR_AUTH_REFRESH_INVALID',
  AUTH_REFRESH_REUSED: 'ERR_AUTH_REFRESH_REUSED',
  // partner:start
  PARTNER_HEADERS_MISSING: 'ERR_PARTNER_HEADERS_MISSING',
  PARTNER_INVALID_KEY: 'ERR_PARTNER_INVALID_KEY',
  PARTNER_REPLAY_REJECTED: 'ERR_PARTNER_REPLAY_REJECTED',
  PARTNER_SIGNATURE_INVALID: 'ERR_PARTNER_SIGNATURE_INVALID',
  // partner:end
  WEBHOOK_SIGNATURE_INVALID: 'ERR_WEBHOOK_SIGNATURE_INVALID',
  FORBIDDEN: 'ERR_FORBIDDEN',
  CSRF_ORIGIN_FORBIDDEN: 'ERR_CSRF_ORIGIN_FORBIDDEN',
  PERMISSION_FORBIDDEN: 'ERR_PERMISSION_FORBIDDEN',
  PERMISSION_ESCALATION_FORBIDDEN: 'ERR_PERMISSION_ESCALATION_FORBIDDEN',
  SELF_LOCKOUT_FORBIDDEN: 'ERR_SELF_LOCKOUT_FORBIDDEN',
  // partner:start
  PARTNER_IP_FORBIDDEN: 'ERR_PARTNER_IP_FORBIDDEN',
  PARTNER_ROUTE_FORBIDDEN: 'ERR_PARTNER_ROUTE_FORBIDDEN',
  // partner:end
  NOT_FOUND: 'ERR_NOT_FOUND',
  ROUTE_NOT_FOUND: 'ERR_ROUTE_NOT_FOUND',
  CONFLICT: 'ERR_CONFLICT',
  PAYLOAD_TOO_LARGE: 'ERR_PAYLOAD_TOO_LARGE',
  RATE_LIMITED: 'ERR_RATE_LIMITED',
  AUTH_LOGIN_LOCKED: 'ERR_AUTH_LOGIN_LOCKED',
  SERVICE_UNAVAILABLE: 'ERR_SERVICE_UNAVAILABLE',
  EXT_ERROR: 'ERR_EXT_ERROR',
  EXT_UNREACHABLE: 'ERR_EXT_UNREACHABLE',
  EXT_TIMEOUT: 'ERR_EXT_TIMEOUT',
  INTERNAL: 'ERR_INTERNAL',
} as const;

export type PlatformErrorCode = (typeof APP_ERROR_CODES)[keyof typeof APP_ERROR_CODES];

declare const DEFINED: unique symbol;

/** A code made by `defineErrorCodes()`; the mark keeps any other string out of `error.code`. */
export type DefinedErrorCode<K extends string = string> = `ERR_${K}` & {
  readonly [DEFINED]: true;
};

/** Every code an error may carry: the platform's and the ones the modules define. */
export type AppErrorCode = PlatformErrorCode | DefinedErrorCode;

/** `ORDER_ALREADY_SHIPPED` → `ERR_ORDER_ALREADY_SHIPPED`; only for the error registry. */
export const toErrorCode = (key: string): string => `ERR_${key}`;

/** `error.origin` for failures raised by this application (integrations use their own code). */
export const APP_ORIGIN = 'APP';
