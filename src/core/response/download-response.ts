/** `inline` lets a browser show the content, `attachment` makes it save the file. */
export type Disposition = 'attachment' | 'inline';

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

  headers(): readonly (readonly [name: string, value: string])[] {
    const { contentType, disposition, fileName } = this.download;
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
}
