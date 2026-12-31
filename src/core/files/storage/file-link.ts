import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { appConfig, authConfig } from '../../../config/platform';
import type { Temporal } from 'temporal-polyfill';
import { nowInstant } from '../../../utils/datetime.util';

/** What a link opens, and how: nothing else of the file is known to whoever follows it. */
export interface LinkTarget {
  storageKey: string;
  fileName: string;
  contentType: string;
  disposition: 'attachment' | 'inline';
}

/** Where a link of the application itself leads (D132), relative to `<API_BASE_PATH>/v1`. */
export const FILE_LINK_PATH = '/files/content';

/**
 * Made from `JWT_SECRET`, so that links need no setting of their own (D128), and for links alone:
 * the text keeps a signature of one kind from being worth anything as the other.
 */
const linkKey = createHmac('sha256', authConfig.JWT_SECRET).update('file-link/v1').digest();

const signatureOf = (payload: string): string =>
  createHmac('sha256', linkKey).update(payload).digest('base64url');

/** As text and not as bytes: two spellings of one signature are two links, and one is not ours. */
const sameText = (left: string, right: string): boolean => {
  const [a, b] = [Buffer.from(left), Buffer.from(right)];
  return a.length === b.length && timingSafeEqual(a, b);
};

const payloadSchema = z.tuple([
  z.string(),
  z.string(),
  z.string(),
  z.enum(['attachment', 'inline']),
  z.number(),
]);

export const signFileLink = (target: LinkTarget, expiresAt: Temporal.Instant): string => {
  const { storageKey, fileName, contentType, disposition } = target;
  const parts = [storageKey, fileName, contentType, disposition, expiresAt.epochMilliseconds];
  const payload = Buffer.from(JSON.stringify(parts)).toString('base64url');
  return `${payload}.${signatureOf(payload)}`;
};

/** What `token` opens; `undefined` for one that was changed, made up, or is over. */
export const readFileLink = (
  token: string,
  now: Temporal.Instant = nowInstant(),
): LinkTarget | undefined => {
  const [payload = '', signature = '', ...rest] = token.split('.');
  if (rest.length > 0 || !sameText(signature, signatureOf(payload))) return undefined;
  const [storageKey, fileName, contentType, disposition, expiresAt] = payloadSchema.parse(
    JSON.parse(Buffer.from(payload, 'base64url').toString()),
  );
  if (now.epochMilliseconds >= expiresAt) return undefined;
  return { storageKey, fileName, contentType, disposition };
};

/**
 * The path of a link, without the origin: the application does not know under which address the
 * world sees it, and the `Host` of a request can be made up.
 */
export const fileLinkPath = (target: LinkTarget, expiresAt: Temporal.Instant): string =>
  `${appConfig.API_BASE_PATH}/v1${FILE_LINK_PATH}?token=${signFileLink(target, expiresAt)}`;
