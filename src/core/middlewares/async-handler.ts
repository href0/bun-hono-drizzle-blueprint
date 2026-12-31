import type { Context, Handler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { InternalServerError } from '../errors/internal-server.error';
import {
  CONTRACT_CHECKS,
  downloadViolation,
  reportViolation,
  successViolation,
} from '../openapi/contract-guard';
import { ApiResponse } from '../response/api-response';
import { DownloadResponse } from '../response/download-response';

export type PureHandler<T = unknown> = (c: Context) => Promise<ApiResponse<T> | DownloadResponse>;

/** NODE_ENV=test: an answer other than the one the route documents fails the request. */
const assertDocumented = (violation: string | undefined): void => {
  if (violation === undefined) return;
  reportViolation(violation);
  throw new InternalServerError(violation);
};

export const asyncHandler = <T>(handler: PureHandler<T>): Handler => {
  return async (c: Context) => {
    const result = await handler(c);
    if (result instanceof ApiResponse) {
      if (CONTRACT_CHECKS) assertDocumented(successViolation(result.statusCode, result.message));
      return c.json(result.toJSON(), result.statusCode as ContentfulStatusCode);
    }
    if (result instanceof DownloadResponse) {
      if (CONTRACT_CHECKS) assertDocumented(downloadViolation(result.download.contentType));
      for (const [name, value] of result.headers()) c.header(name, value);
      return c.body(result.download.stream(), 200);
    }
    return result;
  };
};
