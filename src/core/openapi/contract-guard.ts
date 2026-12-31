import { appConfig } from '../../config/platform';
import { getEndpointContract, setEndpointContract } from '../context/request-context';
import { APP_ERROR_CODES, type AppErrorCode } from '../errors/error-codes';
import { errorRegistry } from '../errors/error-registry';
import type { MessageInput } from '../i18n/translate';
import { logger } from '../logger/logger';

/**
 * The contract guard runs only under `NODE_ENV=test`: every e2e / integration test that reaches a
 * route then proves the response matches what the route documents (`describeEndpoint()`), so the
 * generated API contract cannot promise one message or error code and send another. Production
 * pays nothing. Only the paths the tests execute are proven.
 */
export const CONTRACT_CHECKS = appConfig.NODE_ENV === 'test';

/**
 * Codes sent by the platform's own middlewares (validation, authentication, signature
 * verification, permissions, CSRF, body limit, rate limits, 404 route, error handler). Each documents
 * itself on the routes it guards, so they are allowed on any route; domain codes must be listed
 * by the route's `describeEndpoint({ errors })`, or by the route guard that sends them
 * (`allowDocumentedError()`).
 */
const PLATFORM_CODES: ReadonlySet<AppErrorCode> = new Set([
  APP_ERROR_CODES.INVALID_INPUT,
  APP_ERROR_CODES.INVALID_JSON,
  APP_ERROR_CODES.NON_SNAKE_CASE_KEY,
  APP_ERROR_CODES.UNAUTHORIZED,
  APP_ERROR_CODES.AUTH_TOKEN_EXPIRED,
  APP_ERROR_CODES.AUTH_TOKEN_INVALID,
  APP_ERROR_CODES.WEBHOOK_SIGNATURE_INVALID,
  APP_ERROR_CODES.PERMISSION_FORBIDDEN,
  APP_ERROR_CODES.CSRF_ORIGIN_FORBIDDEN,
  APP_ERROR_CODES.ROUTE_NOT_FOUND,
  APP_ERROR_CODES.PAYLOAD_TOO_LARGE,
  APP_ERROR_CODES.RATE_LIMITED,
  APP_ERROR_CODES.INTERNAL,
]);

/**
 * A guard that runs after `describeEndpoint()` and documents its own error on the route
 * (`documentsForbidden()`) may send it, on that route only. A no-op where no contract is recorded.
 */
export const allowDocumentedError = (status: number, code: AppErrorCode): void => {
  const contract = getEndpointContract();
  if (!contract) return;
  const codes = new Set([...(contract.errorCodes.get(status) ?? []), code]);
  setEndpointContract({
    ...contract,
    errorCodes: new Map([...contract.errorCodes, [status, codes]]),
  });
};

const sameMessage = (sent: MessageInput, documented: MessageInput): boolean =>
  typeof sent === 'string' || typeof documented === 'string'
    ? sent === documented
    : Object.entries(documented).every(
        ([locale, text]) => new Map(Object.entries(sent)).get(locale) === text,
      );

/** Why a success response breaks the route's documented contract, or `undefined`. */
export const successViolation = (status: number, message: MessageInput): string | undefined => {
  const contract = getEndpointContract();
  if (!contract) return undefined;
  const messages = contract.successMessages.get(status);
  if (!messages) {
    const documented = [...contract.successMessages.keys()].join(' / ');
    return `"${contract.summary}" answered ${String(status)}, documented ${documented}`;
  }
  if (!messages.some((documented) => sameMessage(message, documented))) {
    return `"${contract.summary}" sent a success message other than its documented response.message`;
  }
  return undefined;
};

/** Why a file breaks the route's documented contract, or `undefined`. */
export const downloadViolation = (contentType: string): string | undefined => {
  const contract = getEndpointContract();
  if (!contract || contract.downloadTypes?.has(contentType)) return undefined;
  return `"${contract.summary}" sent a file of the type ${contentType}, not documented in describeEndpoint({ response: { file } })`;
};

/** Why an error response breaks the definition of its code or the route's documented codes, or `undefined`. */
export const errorViolation = (
  status: number,
  code: AppErrorCode,
  type: string,
): string | undefined => {
  const entry = errorRegistry.entryOf(code);
  if (entry === undefined) {
    return `${code} is not defined: neither in APP_ERROR_CODES nor by defineErrorCodes()`;
  }
  if (entry.status !== status || entry.type !== type) {
    return `${code} sent as ${String(status)} ${type}; it is defined as ${String(entry.status)} ${entry.type}`;
  }
  const contract = getEndpointContract();
  if (!contract || PLATFORM_CODES.has(code)) return undefined;
  if (contract.errorCodes.get(status)?.has(code)) return undefined;
  return `"${contract.summary}" sent ${String(status)} ${code}, not documented in describeEndpoint({ errors })`;
};

/**
 * Logged at `fatal`: tests run with `LOG_LEVEL=fatal`, and the failing request is answered 500,
 * so the reason must be visible next to the failed assertion.
 */
export const reportViolation = (violation: string): void => {
  logger.fatal({ violation }, 'API contract violation');
};
