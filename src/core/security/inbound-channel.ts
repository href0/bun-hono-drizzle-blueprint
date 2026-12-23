import type { MiddlewareHandler } from 'hono';
import { matchRoutePattern } from '../../utils/route-match.util';
import type { ErrorSpec } from '../openapi/describe-endpoint';

/** A request header that carries (part of) the credentials of a channel, as OpenAPI states it. */
export interface HeaderSecurityScheme {
  readonly type: 'apiKey';
  readonly in: 'header';
  readonly name: string;
  readonly description?: string;
}

/**
 * Versioned routes whose callers prove themselves in another way than an access token (D103).
 * `src/app.ts` lists the channels of the application (`INBOUND_CHANNELS`), and everything that has
 * to know them reads that list: the rate limits, the guard, `authenticate()` and the OpenAPI
 * document. Vendor webhooks are not one: they live outside `/v1` (`WEBHOOK_VENDORS`, D23).
 */
export interface InboundChannel {
  /** Relative to `<API_BASE_PATH>/v1` (`/devices`): the channel owns it and everything below. */
  readonly prefix: string;
  /**
   * Refuses a caller that does not prove itself; mounted on `<basePath>/*` before `authenticate()`.
   * It also limits the callers it accepts, each by its own quota: the channel is outside the global
   * limit per IP, which counts only its refused attempts (D29).
   */
  readonly guard: (basePath: string) => MiddlewareHandler;
  /**
   * Whether the guard verified the caller of the current request. `authenticate()` lets a route of
   * the channel through only then: without its guard the route is closed, never open.
   */
  readonly isVerified: () => boolean;
  /** The headers the guard reads, all required together, by OpenAPI scheme name. */
  readonly securitySchemes: Readonly<Record<string, HeaderSecurityScheme>>;
  /** What the guard answers with, documented on every operation of the channel. */
  readonly errors: readonly ErrorSpec[];
}

/** The channel a versioned path (relative to `<API_BASE_PATH>/v1`) belongs to, if any. */
export const inboundChannelOf = (
  channels: readonly InboundChannel[],
  path: string,
): InboundChannel | undefined =>
  channels.find(({ prefix }) => matchRoutePattern(`${prefix}/*`, path));
