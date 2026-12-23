import pino, { type LoggerOptions } from 'pino';
import { appConfig, hostTimeZone, type AppConfig } from '../../config/platform';
import { formatWallClock, nowInstant } from '../../utils/datetime.util';
import { getRequestContext } from '../context/request-context';
import { safeErrorMessage, serializeError } from './error-serializer';

/** Adds request correlation to every log line, so callers never pass `requestId` manually. */
export const requestContextMixin = (): Record<string, string> => {
  const context = getRequestContext();
  return context ? { requestId: context.requestId, actor: context.actor } : {};
};

/**
 * A call without a message (`logger.error(err)`, `logger.error({ err })`) makes Pino copy the raw
 * message of the error into `msg`, past the serializers: give it the safe one (D86).
 */
const logWithSafeMessage: NonNullable<LoggerOptions['hooks']>['logMethod'] = function (
  args,
  method,
) {
  const [first, message] = args as unknown[];
  const error = typeof first === 'object' && first !== null && 'err' in first ? first.err : first;
  if (message === undefined && error instanceof Error) {
    method.apply(this, [first, safeErrorMessage(error)] as unknown as typeof args);
    return;
  }
  method.apply(this, args);
};

/** `"time"` in the wall clock of `zone` with its offset, e.g. `2026-10-05 11:27:43.123 +07:00`. */
export const wallClockTimestamp =
  (zone: string): (() => string) =>
  () =>
    `,"time":"${formatWallClock(nowInstant(), zone)}"`;

/**
 * Builds Pino options from validated config. Kept pure so every environment branch is unit-testable:
 * - development: pretty single-line logs timed in `displayTimeZone` (the host's zone — follows the
 *   developer wherever they are, offset printed so it stays unambiguous);
 * - elsewhere: JSON lines with an ISO 8601 UTC `time`, readable raw on a server and parsed natively
 *   by log pipelines, which show it in each viewer's own zone.
 */
export const buildLoggerOptions = (
  config: Pick<AppConfig, 'NODE_ENV' | 'LOG_LEVEL' | 'APP_NAME'>,
  displayTimeZone: string,
): LoggerOptions => ({
  level: config.LOG_LEVEL,
  timestamp:
    config.NODE_ENV === 'development'
      ? wallClockTimestamp(displayTimeZone)
      : pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'password',
      '*.password',
      'passwordHash',
      '*.passwordHash',
      'token',
      '*.token',
      'accessToken',
      '*.accessToken',
      'refreshToken',
      '*.refreshToken',
      'cookie',
      'req.headers.authorization',
      'req.headers.cookie',
      'authorization',
      'apiKey',
      '*.apiKey',
      'secret',
      '*.secret',
      'nik',
      'creditCard',
    ],
    censor: '[REDACTED]',
  },
  // `error` too: without a serializer an Error is written with all its own fields.
  serializers: { err: serializeError, error: serializeError },
  hooks: { logMethod: logWithSafeMessage },
  transport:
    config.NODE_ENV === 'development'
      ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: false, // `time` is already a wall-clock string (wallClockTimestamp)
            ignore: 'pid,hostname',
            singleLine: true,
          },
        }
      : undefined,
  base: {
    app: config.APP_NAME,
    env: config.NODE_ENV,
  },
  mixin: requestContextMixin,
});

export const logger = pino(buildLoggerOptions(appConfig, hostTimeZone));
