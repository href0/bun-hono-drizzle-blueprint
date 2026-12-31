import { createHash, createHmac } from 'node:crypto';

/** RFC 3986, as the signature wants it: `encodeURIComponent()` leaves five characters alone. */
const encode = (text: string): string =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

const hmac = (key: string | Buffer, text: string): Buffer =>
  createHmac('sha256', key).update(text).digest();

/**
 * The presigned address `address` with `answer` (`response-content-…`) added, signed anew: AWS
 * Signature Version 4 in the query, for a GET that signs no header but `Host`. Not left to
 * `Bun.S3Client.presign()`, which refuses an address longer than about 960 characters: a file name
 * of some 30 Chinese characters is enough. Everything else in `address` stays what Bun made of the
 * settings: host, path, key, region and time.
 */
export const signS3Link = (
  address: string,
  answer: Readonly<Record<string, string>>,
  secretAccessKey: string,
): string => {
  const { origin, host, pathname, searchParams } = new URL(address);
  searchParams.delete('X-Amz-Signature');
  for (const [name, value] of Object.entries(answer)) searchParams.set(name, value);
  const query = [...searchParams]
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .sort()
    .join('&');

  // `<access key>/<day>/<region>/s3/aws4_request`
  const scope = (searchParams.get('X-Amz-Credential') ?? '').split('/').slice(-4);
  const request = ['GET', pathname, query, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const text = [
    'AWS4-HMAC-SHA256',
    searchParams.get('X-Amz-Date') ?? '',
    scope.join('/'),
    createHash('sha256').update(request).digest('hex'),
  ].join('\n');
  const key = scope.reduce<string | Buffer>(hmac, `AWS4${secretAccessKey}`);
  return `${origin}${pathname}?${query}&X-Amz-Signature=${hmac(key, text).toString('hex')}`;
};
