import { describe, expect, it } from 'bun:test';
import { contentDisposition } from './download-response';

/** The two names a client reads from the header; what is left of it must be nothing. */
const parsed = (header: string): { plain: string; whole: string } => {
  const match =
    /^(?:attachment|inline); filename="([^"\\]*)"; filename\*=UTF-8''([\w!#$&+.^`|~%-]*)$/.exec(
      header,
    );
  if (match === null) throw new Error(`Not a Content-Disposition: ${header}`);
  return { plain: match[1], whole: decodeURIComponent(match[2]) };
};

describe('contentDisposition', () => {
  it.each([
    ['laporan.pdf', 'laporan.pdf'],
    ['laporan "akhir".pdf', 'laporan _akhir_.pdf'],
    ['50%.pdf', '50_.pdf'],
    ["it's (1)*.pdf", "it's (1)*.pdf"],
    ['a\\b;c=d.pdf', 'a_b;c=d.pdf'],
    ['レポート é.pdf', '____ _.pdf'],
    ['a\r\nSet-Cookie: x=1.pdf', 'a__Set-Cookie: x=1.pdf'],
    ['🙂.pdf', '__.pdf'],
  ])('%j arrives whole, and as ASCII', (name, plain) => {
    expect(parsed(contentDisposition('attachment', name))).toEqual({ plain, whole: name });
  });

  it('half a character is no reason to fail', () => {
    expect(parsed(contentDisposition('inline', 'a\ud800.pdf')).whole).toBe('a\ufffd.pdf');
  });

  it('can be a header, whatever the name', () => {
    for (const name of ['a\r\nb', 'レ', '"', '\0', '\u202e']) {
      const headers = new Headers({ 'Content-Disposition': contentDisposition('inline', name) });
      expect(headers.get('Content-Disposition')).toStartWith('inline; ');
    }
  });
});
