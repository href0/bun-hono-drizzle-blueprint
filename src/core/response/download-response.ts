import { ServiceUnavailableError } from '../errors';
import { logger } from '../logger';

/** `inline` lets a browser show the content, `attachment` makes it save the file. */
export type Disposition = 'attachment' | 'inline';

/**
 * What a browser shows without running anything of it. Every other type is sent as `attachment`,
 * whatever the handler asked for: a CSV or an HTML shown by the browser could run as a page.
 */
export const INLINE_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

/** A content that is sent as it is, not as JSON. */
export interface Download {
  /** Called once, when the answer is sent: the content is never held in memory as a whole. */
  stream: () => ReadableStream<Uint8Array>;
  contentType: string;
  /** Any text: a name a person gave it is made safe for the header here. */
  fileName: string;
  disposition: Disposition;
}

/**
 * `Content-Disposition` (RFC 6266) for any name. `filename*` carries the whole name, `filename` an
 * ASCII form for clients that do not know the other: without quotes, `\` and `%`, which they read in
 * different ways. No character of the name can end the value or start another header.
 */
export const contentDisposition = (disposition: Disposition, fileName: string): string => {
  const name = fileName.toWellFormed();
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename="${plain}"; filename*=UTF-8''${encoded}`;
};

/**
 * What a handler returns instead of an `ApiResponse` when the answer is a file (D132). The route
 * documents it with `describeEndpoint({ response: { file } })`.
 */
export class DownloadResponse {
  constructor(public readonly download: Download) {}

  /** `inline` only for `INLINE_TYPES`. */
  get disposition(): Disposition {
    const { contentType, disposition } = this.download;
    return INLINE_TYPES.has(contentType) ? disposition : 'attachment';
  }

  headers(): readonly (readonly [name: string, value: string])[] {
    const { contentType, fileName } = this.download;
    const { disposition } = this;
    return [
      ['Content-Type', contentType],
      ['Content-Disposition', contentDisposition(disposition, fileName)],
      // The type is what it is: a browser that guesses could run a content as a page.
      ['X-Content-Type-Options', 'nosniff'],
      // Who may read it was checked for this request, not for the next person at this computer.
      ['Cache-Control', 'private, no-store'],
      // `<img src>` in a frontend of another origin; the platform's default would block it. Nothing
      // is open by that: a request without the token or the signature gets no file.
      ['Cross-Origin-Resource-Policy', 'cross-origin'],
    ];
  }

  /**
   * The content as it is sent. A source that fails on the way errors the stream, so the server
   * breaks the connection off and no client takes a part for the whole file. The failure is logged
   * here, except a `ServiceUnavailableError`: the storage logged its 503 with the key already, so a
   * source of your own that errors with a 503 logs it itself. A client that went away is no failure.
   */
  body(): ReadableStream<Uint8Array> {
    const { contentType } = this.download;
    const reader = this.download.stream().getReader();
    let cancelled = false;
    return new ReadableStream<Uint8Array>(
      {
        pull: async (controller): Promise<void> => {
          try {
            const { done, value } = await reader.read();
            if (cancelled) return;
            if (done) controller.close();
            else controller.enqueue(value);
          } catch (err: unknown) {
            if (cancelled) return;
            // Pulled in the context it was made in, so the line names the request (`requestId`).
            if (!(err instanceof ServiceUnavailableError)) {
              logger.error({ err, contentType }, 'Download broke off; the connection is closed');
            }
            controller.error(err);
          }
        },
        cancel: (reason: unknown): Promise<void> => {
          cancelled = true;
          return reader.cancel(reason);
        },
      },
      // Nothing is read before the client asks for it.
      { highWaterMark: 0 },
    );
  }
}
