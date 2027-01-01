import { describe, expect, it, spyOn } from 'bun:test';
import { ServiceUnavailableError } from '../errors';
import {
  getRequestContext,
  runWithRequestContext,
  type RequestContext,
} from '../context/request-context';
import { logger } from '../logger';
import { contentDisposition, DownloadResponse, type Download } from './download-response';

const chunks = (...parts: (string | Error)[]): ReadableStream<Uint8Array> => {
  const left = [...parts];
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = left.shift();
      if (next === undefined) controller.close();
      else if (next instanceof Error) controller.error(next);
      else controller.enqueue(new TextEncoder().encode(next));
    },
  });
};

const responseOf = (download: Partial<Download>): DownloadResponse =>
  new DownloadResponse({
    contentType: 'text/csv',
    fileName: 'tasks.csv',
    disposition: 'inline',
    stream: () => chunks('a,b\n'),
    ...download,
  });

const headerOf = (response: DownloadResponse, name: string): string | undefined =>
  response.headers().find(([header]) => header === name)?.[1];

describe('DownloadResponse', () => {
  it('sends inline only what a browser shows without running it', () => {
    expect(headerOf(responseOf({}), 'Content-Disposition')).toStartWith('attachment; ');
    expect(headerOf(responseOf({ contentType: 'text/html' }), 'Content-Disposition')).toStartWith(
      'attachment; ',
    );
    for (const contentType of ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']) {
      const response = responseOf({ contentType });
      expect(headerOf(response, 'Content-Disposition')).toStartWith('inline; ');
      expect(responseOf({ contentType, disposition: 'attachment' }).disposition).toBe('attachment');
    }
  });

  it('a storage that fails on the way is not logged again: it logged its 503 itself', async () => {
    const error = spyOn(logger, 'error').mockImplementation(() => undefined);
    try {
      const reason = new ServiceUnavailableError();
      const body = responseOf({ stream: () => chunks(reason) }).body();
      expect(await new Response(body).text().catch((failure: unknown) => failure)).toBe(reason);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it('a source that fails on the way errors the body and is logged, with its request', async () => {
    const seen: (string | undefined)[] = [];
    const error = spyOn(logger, 'error').mockImplementation(() => {
      seen.push(getRequestContext()?.requestId);
    });
    try {
      const reason = new Error('storage gone');
      const context = { requestId: 'req-1', actor: 'user:ada' } as unknown as RequestContext;
      // Built in the handler, sent after it returned.
      const body = runWithRequestContext(context, () =>
        responseOf({ stream: () => chunks('a,b\n', reason) }).body(),
      );
      // Whatever context the server reads it in.
      const other = { requestId: 'other', actor: 'system' } as unknown as RequestContext;
      const sent = runWithRequestContext(other, () =>
        new Response(body).text().catch((failure: unknown) => failure),
      );
      expect(await sent).toBe(reason);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0]?.[0]).toMatchObject({ err: reason, contentType: 'text/csv' });
      expect(seen).toEqual(['req-1']);
    } finally {
      error.mockRestore();
    }
  });

  it('sends the whole content, and a client that goes away is not logged', async () => {
    const error = spyOn(logger, 'error').mockImplementation(() => undefined);
    try {
      expect(await new Response(responseOf({ stream: () => chunks('a', 'b') }).body()).text()).toBe(
        'ab',
      );
      let cancelled: unknown;
      const source = new ReadableStream<Uint8Array>({
        cancel: (reason) => {
          cancelled = reason;
        },
      });
      await responseOf({ stream: () => source })
        .body()
        .cancel('gone');
      expect(cancelled).toBe('gone');

      // Gone while a read waits: the read ends when the source is cancelled.
      const silent = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) });
      const reader = responseOf({ stream: () => silent })
        .body()
        .getReader();
      const waiting = reader.read();
      // The source is asked before the client goes.
      await Bun.sleep(5);
      await reader.cancel('gone');
      expect((await waiting).done).toBe(true);
      await Bun.sleep(1);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});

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
