import { describe, expect, it } from 'bun:test';
import { createHmac } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { authConfig } from '../../../config/platform';
import { signAccessToken } from '../../security/jwt';
import { fileLinkPath, readFileLink, signFileLink, type LinkTarget } from './file-link';

const NOW = Temporal.Instant.from('2026-12-29T03:00:00Z');
const END = NOW.add({ seconds: 300 });
const target: LinkTarget = {
  storageKey: '2026/12/0192f1d0-7c2e-7a51-9b3e-000000000001',
  fileName: 'laporan "akhir" é.pdf',
  contentType: 'application/pdf',
  disposition: 'inline',
};

describe('links of the application (D132)', () => {
  it('open what was signed, until the moment they end', () => {
    const token = signFileLink(target, END);
    expect(readFileLink(token, NOW)).toEqual(target);
    expect(readFileLink(token, END.subtract({ milliseconds: 1 }))).toEqual(target);
    expect(readFileLink(token, END)).toBeUndefined();
  });

  it('one changed character anywhere, and nothing opens', () => {
    const token = signFileLink(target, END);
    for (let at = 0; at < token.length; at += 1) {
      for (const other of ['A', 'B', '_', '.', '=']) {
        if (token[at] === other) continue;
        const changed = token.slice(0, at) + other + token.slice(at + 1);
        expect([at, other, readFileLink(changed, NOW)]).toEqual([at, other, undefined]);
      }
    }
  });

  it('a second spelling of the same signature is not a second link', () => {
    const token = signFileLink(target, END);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    // The last character has two bits that decode to nothing: four of these are the same bytes.
    const opening = Array.from(alphabet).filter((last) =>
      readFileLink(token.slice(0, -1) + last, NOW),
    );
    expect(opening).toEqual([token.slice(-1)]);
    expect(readFileLink(`${token}=`, NOW)).toBeUndefined();
  });

  it('are signed with a key of their own, not with the secret of the access tokens', () => {
    const [payload = '', signature] = signFileLink(target, END).split('.');
    const plain = createHmac('sha256', authConfig.JWT_SECRET).update(payload).digest('base64url');
    expect(signature).not.toBe(plain);
  });

  it('nothing opens with a part of another link, without one, or with another token of ours', async () => {
    const partsOf = (one: LinkTarget): { payload: string; signature: string } => {
      const [payload = '', signature = ''] = signFileLink(one, END).split('.');
      return { payload, signature };
    };
    const mine = partsOf(target);
    const other = partsOf({ ...target, storageKey: '2026/12/other' });
    const { token: access } = await signAccessToken({ userId: crypto.randomUUID() });
    for (const token of [
      `${other.payload}.${mine.signature}`,
      `${mine.payload}.`,
      mine.payload,
      `${mine.payload}.${mine.signature}.`,
      '',
      '.',
      access,
      access.split('.').slice(0, 2).join('.'),
    ]) {
      expect([token, readFileLink(token, NOW)]).toEqual([token, undefined]);
    }
  });

  it('are a path: under which address the API is reached is not known here', () => {
    const path = fileLinkPath(target, END);
    expect(path).toStartWith('/api/v1/files/content?token=');
    expect(new URL(path, 'https://api.example.com').searchParams.get('token')).toBe(
      signFileLink(target, END),
    );
  });
});
