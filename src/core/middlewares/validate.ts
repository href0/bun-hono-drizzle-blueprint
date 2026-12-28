import type { Context, MiddlewareHandler } from 'hono';
import { uniqueSymbol } from 'hono-openapi';
import { z } from 'zod';
import { builtInMessage } from '../../config/platform';
import { findNonSnakeCaseKeys, snakeToCamelCasePreserving } from '../../utils/case-converter.util';
import { ApiError } from '../errors/api-error';
import { APP_ERROR_CODES } from '../errors/error-codes';
import { ValidationError } from '../errors/validation.error';
import { I18N_MESSAGES } from '../i18n/messages';
import { describeRequest } from '../openapi/request-spec';

const MESSAGES = { error: builtInMessage };

/**
 * What one answer lists at most (D96). Without a bound a small request takes a huge answer, and as
 * much in the log: every wrong key or value is one entry, naming the whole path to it.
 */
const MAX_DETAILS = 100;
const MAX_FIELD_LENGTH = 200;

const shorten = (field: string): string =>
  field.length > MAX_FIELD_LENGTH ? `${field.slice(0, MAX_FIELD_LENGTH)}…` : field;

export interface ValidationSchemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
  /**
   * Top-level body fields (snake_case names) holding free-form dictionaries: their content keeps
   * its keys as sent and is not checked for snake_case. Prefer `{ key, value }` arrays in public
   * contracts; use this only when a dictionary is unavoidable.
   */
  preserveKeys?: readonly string[];
  /**
   * `verbatim`: the body keeps its keys exactly as sent — no snake_case check, no camelCase
   * conversion — for payloads whose contract belongs to someone else (vendor webhooks, D23).
   * Allowed only in `*.webhook.*` files (ESLint `local/inbound-channel`). Default `snake_case`.
   */
  bodyKeys?: 'snake_case' | 'verbatim';
}

/**
 * Snake_case request contract: clients send snake_case keys (like every response). A key in any
 * other casing is rejected with 400 instead of being silently ignored; accepted payloads are
 * converted to camelCase so DTOs keep TypeScript naming. Route params are not converted.
 */
const toCamelCasePayload = (payload: unknown, preserveKeys: readonly string[]): unknown => {
  const offending = findNonSnakeCaseKeys(payload, preserveKeys, MAX_DETAILS);
  if (offending.length > 0) {
    throw new ValidationError(I18N_MESSAGES.NON_SNAKE_CASE_KEYS, {
      code: APP_ERROR_CODES.NON_SNAKE_CASE_KEY,
      details: offending.map((field) => ({
        field: shorten(field),
        verbatimField: true,
        message: I18N_MESSAGES.NON_SNAKE_CASE_KEY_DETAIL,
      })),
    });
  }
  return snakeToCamelCasePreserving(payload, preserveKeys);
};

/**
 * Validates and converts the request, and documents it: the same schemas become the OpenAPI request
 * body and parameters of the route (read by `hono-openapi` through `uniqueSymbol`).
 */
export const validate = (schemas: ValidationSchemas): MiddlewareHandler => {
  const preserveKeys = schemas.preserveKeys ?? [];

  const middleware: MiddlewareHandler = async (c, next) => {
    try {
      if (schemas.body) {
        const parsedBody = await parseRequestBody(c);
        const rawBody =
          schemas.bodyKeys === 'verbatim'
            ? parsedBody
            : toCamelCasePayload(parsedBody, preserveKeys);
        const validatedBody: unknown = await schemas.body.parseAsync(rawBody, MESSAGES);
        c.set('validatedBody', validatedBody);
      }

      if (schemas.query) {
        const rawQuery = toCamelCasePayload(c.req.query(), []);
        const validatedQuery: unknown = await schemas.query.parseAsync(rawQuery, MESSAGES);
        c.set('validatedQuery', validatedQuery);
      }

      if (schemas.params) {
        const rawParams = c.req.param();
        const validatedParams: unknown = await schemas.params.parseAsync(rawParams, MESSAGES);
        c.set('validatedParams', validatedParams);
      }

      await next();
    } catch (error: unknown) {
      if (error instanceof z.ZodError) {
        const errorMessages = error.issues.slice(0, MAX_DETAILS).map((err) => ({
          field: shorten(err.path.join('.')),
          message: err.message,
        }));
        throw new ValidationError(I18N_MESSAGES.VALIDATION_FAILED, { details: errorMessages });
      }
      throw error;
    }
  };

  return Object.assign(middleware, { [uniqueSymbol]: { spec: describeRequest(schemas) } });
};

/**
 * Parses the request body safely based on Content-Type.
 *
 * Behavior:
 * - Returns parsed JSON object if Content-Type includes 'application/json'
 * - Returns empty object {} for requests with no body or non-JSON content types
 * - Throws ValidationError explicitly if Content-Type is application/json but body is malformed
 *
 * This ensures "malformed JSON" and "missing body" produce distinct, actionable error messages
 * rather than both silently collapsing to {} and producing misleading Zod field errors.
 */
const parseRequestBody = async (c: Context): Promise<unknown> => {
  const contentType = c.req.header('content-type') ?? '';

  if (!contentType.includes('application/json')) {
    return {};
  }

  try {
    return (await c.req.json()) as unknown;
  } catch (error: unknown) {
    // A body over the limit of its route fails while it is read (413): that is not malformed JSON.
    if (error instanceof ApiError) throw error;
    throw new ValidationError(I18N_MESSAGES.INVALID_JSON_BODY, {
      code: APP_ERROR_CODES.INVALID_JSON,
      details: [{ field: 'body', message: I18N_MESSAGES.INVALID_JSON_DETAIL }],
    });
  }
};

export const getValidatedBody = <T>(c: Context): T => {
  return c.get('validatedBody') as T;
};

export const getValidatedQuery = <T>(c: Context): T => {
  return c.get('validatedQuery') as T;
};

export const getValidatedParams = <T>(c: Context): T => {
  return c.get('validatedParams') as T;
};
