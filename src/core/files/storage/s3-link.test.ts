import { describe, expect, it } from 'bun:test';
import { contentDisposition } from '../../response/download-response';
import { signS3Link } from './s3-link';

const signatureOf = (url: string): string | null =>
  new URL(url).searchParams.get('X-Amz-Signature');

/** That a server accepts one, with a long name too: test/integration/files.int.ts. */
describe('signS3Link', () => {
  it('signs the published example of AWS (Signature Version 4, query parameters)', () => {
    const address =
      'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256' +
      '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
      '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-Signature=old&X-Amz-SignedHeaders=host';
    const signed = signS3Link(address, {}, 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY');
    expect(signatureOf(signed)).toBe(
      'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it.each([
    ['a plain endpoint', 'http://127.0.0.1:7070', 'laporan.pdf'],
    ['an endpoint with a path', 'https://storage.example.com/s3', 'é "a" (1)*!\'~.pdf'],
    ['Amazon', 'https://s3.ap-southeast-3.amazonaws.com', 'a+b & c=d?.pdf'],
  ])('%s: the signature Bun makes, where Bun can', (_title, endpoint, name) => {
    const secretAccessKey = 'a-secret';
    const client = new Bun.S3Client({
      endpoint,
      region: 'ap-southeast-3',
      bucket: 'documents',
      accessKeyId: 'an-id',
      secretAccessKey,
    });
    const disposition = contentDisposition('inline', name);
    const whole = client.presign('2026/12/key', {
      expiresIn: 60,
      type: 'application/pdf',
      contentDisposition: disposition,
    });
    // The second may have changed between two calls of `presign()`: from the same address instead.
    const bare = new URL(whole);
    bare.searchParams.delete('response-content-disposition');
    bare.searchParams.delete('response-content-type');
    const signed = signS3Link(
      bare.href,
      {
        'response-content-type': 'application/pdf',
        'response-content-disposition': disposition,
      },
      secretAccessKey,
    );
    expect(signatureOf(signed)).toBe(signatureOf(whole));
    expect(new URL(signed).pathname).toBe(new URL(whole).pathname);
    expect([...new URL(signed).searchParams].sort()).toEqual(
      [...new URL(whole).searchParams].sort(),
    );
  });
});
