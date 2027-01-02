import { afterAll, describe, expect, it } from 'bun:test';
import fs, { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JOBS } from '../job/jobs';
import { pdfText } from '../../../../test/helpers/pdf-text';
import {
  PDF_CHUNK_BYTES,
  PDF_FONT_FILES,
  mayRead,
  PDFKIT_DATA,
  writePdfJob,
  type PdfDefinition,
  type WritePdfMessage,
} from './write-pdf-job';

const folder = mkdtempSync(join(tmpdir(), 'write-pdf-job-'));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** What the job sends for a definition written as the server writes it, run in this process. */
const messagesOf = async (definition: unknown): Promise<WritePdfMessage[]> => {
  const path = join(folder, `${crypto.randomUUID()}.json`);
  await Bun.write(path, typeof definition === 'string' ? definition : JSON.stringify(definition));
  const messages: WritePdfMessage[] = [];
  await writePdfJob([path], (message) => {
    messages.push(message as WritePdfMessage);
    return Promise.resolve();
  });
  return messages;
};

/** The PDF the messages carry, and their end. */
const pdfOf = async (definition: PdfDefinition): Promise<{ pdf: Uint8Array; pages: number }> => {
  const messages = await messagesOf(definition);
  const end = messages.at(-1);
  if (end === undefined || !('end' in end)) throw new Error(`No PDF: ${JSON.stringify(end)}`);
  const pieces = messages.slice(0, -1).map((message) => {
    if (!('chunk' in message)) throw new Error('A piece expected');
    return Uint8Array.fromBase64(message.chunk);
  });
  return { pdf: new Uint8Array(await new Blob(pieces).arrayBuffer()), pages: end.pages };
};

const refusalOf = async (definition: unknown): Promise<WritePdfMessage | undefined> => {
  const messages = await messagesOf(definition);
  expect(messages).toHaveLength(1);
  return messages[0];
};

/** One pixel, as a `data:` URL. */
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

describe('writePdfJob (D136, D137)', () => {
  it('is the job `write-pdf`', () => {
    expect(JOBS['write-pdf']).toBe(writePdfJob);
  });

  it('repeats the header of a table on every page it runs over, and numbers the pages', async () => {
    const rows = Array.from({ length: 120 }, (_, index) => [`Item ${String(index + 1)}`, '1']);
    const { pdf, pages } = await pdfOf({
      content: [
        { text: 'Order A-1', fontSize: 18 },
        { table: { headerRows: 1, body: [['Description', 'Quantity'], ...rows] } },
      ],
      header: { text: 'Example Ltd', alignment: 'right' },
      footer: { text: 'Page {page} of {pages}', alignment: 'center' },
    });

    const text = await pdfText(pdf);
    expect(pages).toBeGreaterThan(1);
    expect(text).toHaveLength(pages);
    text.forEach((page, index) => {
      expect(page).toContain('Description Quantity');
      expect(page).toContain('Example Ltd');
      expect(page).toContain(`Page ${String(index + 1)} of ${String(pages)}`);
    });
    expect(text[0]).toContain('Order A-1');
    expect(text.join('\n')).toContain('Item 120');
  });

  it('writes the letters its font has beyond Latin as they are', async () => {
    const lines = ['Pesanan Ibu Siti', 'Заказ №7', 'Παραγγελία', 'Đơn hàng tiếng Việt', 'ç ñ ß ø'];
    const { pdf } = await pdfOf({ content: lines });
    const [text] = await pdfText(pdf);
    for (const line of lines) expect(text).toContain(line);
  });

  it('sends the PDF in pieces of at most 48 KB, the last one with the end', async () => {
    // A text too varied to compress well, over several pieces.
    const words = Array.from({ length: 6000 }, () => crypto.randomUUID()).join(' ');
    const messages = await messagesOf({ content: words, compress: false });
    const pieces = messages.filter((message) => 'chunk' in message);
    expect(pieces.length).toBeGreaterThan(1);
    for (const piece of pieces) {
      expect(Uint8Array.fromBase64(piece.chunk).length).toBeLessThanOrEqual(PDF_CHUNK_BYTES);
    }
    expect(messages.at(-1)).toEqual({ end: true, pages: expect.any(Number) as number });
    const first = Uint8Array.fromBase64(pieces[0].chunk);
    expect(new TextDecoder().decode(first.subarray(0, 5))).toBe('%PDF-');
  });

  it('takes an image given as a data: URL', async () => {
    const messages = await messagesOf({ content: [{ image: PIXEL, width: 20 }] });
    expect(messages.at(-1)).toMatchObject({ end: true, pages: 1 });
  });

  it('lays out what only looks like a source: a style called image, base64 in its object forms', async () => {
    const definitions: unknown[] = [
      {
        content: [{ text: 'x', style: 'image' }],
        styles: { image: { alignment: 'center' }, url: { color: 'blue' } },
      },
      { content: [{ image: { url: PIXEL }, width: 20 }] },
      { content: [{ image: 'logo' }], images: { logo: { url: PIXEL } } },
      { content: [{ attachment: { src: 'data:text/plain;base64,aGk=', name: 'hi.txt' } }] },
      {
        content: [{ attachment: 'a' }],
        attachments: { a: { src: { url: 'data:text/plain;base64,aGk=' } } },
      },
      { content: ['x'], files: { a: { src: 'data:text/plain;base64,aGk=', name: 'a.txt' } } },
      // PDF/A reads the colour profile pdfkit brings.
      { content: ['x'], version: '1.4', subset: 'PDF/A-1b' },
      {
        content: [
          {
            svg: `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><image href="${PIXEL}" width="5" height="5"/></svg>`,
          },
        ],
      },
    ];
    for (const definition of definitions) {
      expect((await messagesOf(definition)).at(-1)).toMatchObject({ end: true });
    }
  });

  it('gives the file system back as it was once the PDF is made, or refused', async () => {
    const { readFileSync, promises } = fs;
    const { readFile } = promises;
    const { fetch } = globalThis;
    await messagesOf({ content: 'x' });
    await messagesOf({ content: [{ image: '/etc/hostname' }] });
    expect(fs.readFileSync).toBe(readFileSync);
    expect(fs.promises.readFile).toBe(readFile);
    expect(globalThis.fetch).toBe(fetch);
  });

  it('lets itself read only its fonts and the data of pdfkit, however the path is written', () => {
    const data = PDFKIT_DATA;
    const profile = `${data}sRGB_IEC61966_2_1.icc`;
    expect(mayRead(PDF_FONT_FILES.normal)).toBe(true);
    expect(mayRead(profile)).toBe(true);
    expect(mayRead(new URL(`file://${profile}`))).toBe(true);
    expect(mayRead(`file://${profile}`)).toBe(true);
    expect(mayRead(`${data}../../package.json`)).toBe(false);
    expect(mayRead(`${data}..`)).toBe(false);
    expect(mayRead('/etc/hostname')).toBe(false);
    expect(mayRead('data:/../etc/hostname')).toBe(false);
    expect(mayRead(3)).toBe(false);
    expect(mayRead(Buffer.from(PDF_FONT_FILES.normal))).toBe(false);
  });

  it('opens only its own fonts', () => {
    for (const font of Object.values(PDF_FONT_FILES))
      expect(Bun.file(font).size).toBeGreaterThan(0);
  });

  describe('refuses a definition that points to a file or an address, and fetches nothing', () => {
    // A server of the test's own: a spy on `fetch` would see nothing, since the job replaces
    // `fetch` while it lays out; this one counts what reaches it.
    let reached = 0;
    const listener = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => {
        reached += 1;
        return new Response('x');
      },
    });
    afterAll(async () => {
      expect(reached).toBe(0);
      await listener.stop(true);
    });

    const cases: readonly [string, unknown][] = [
      ['an image by its path', { content: [{ image: '/etc/hostname' }] }],
      ['an image by a file: URL', { content: [{ image: 'file:///etc/hostname' }] }],
      ['an image by an address', { content: [{ image: 'https://example.com/logo.png' }] }],
      [
        'an image of the dictionary by an address that answers',
        { content: [{ image: 'logo' }], images: { logo: { url: `${listener.url.href}logo.png` } } },
      ],
      [
        'an image inside an SVG by an address that answers (pdfmake reads it as a path)',
        {
          content: [
            {
              svg: `<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><image href="${listener.url.href}logo.png" width="5" height="5"/></svg>`,
            },
          ],
        },
      ],
      [
        'an image of the dictionary by its path',
        { content: [{ image: 'logo' }], images: { logo: '/etc/hostname' } },
      ],
      [
        'an image of the dictionary by an address',
        { content: [{ image: 'logo' }], images: { logo: { url: 'http://127.0.0.1:9/logo.png' } } },
      ],
      [
        'an image inside an SVG',
        {
          content: [
            {
              svg: '<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><image href="/etc/hostname" width="5" height="5"/></svg>',
            },
          ],
        },
      ],
      [
        'an attachment by its path',
        { content: [{ attachment: 'a' }], attachments: { a: { src: '/etc/hostname' } } },
      ],
      ['a file to embed by its path', { content: ['x'], files: { a: { src: '/etc/hostname' } } }],
      ['a font file of the job, as an image', { content: [{ image: PDF_FONT_FILES.normal }] }],
      // pdfmake checks text only: a number of an attached file reaches the file system as a descriptor
      // (an image by a number pdfmake refuses itself, before anything is read).
      ['an image by a number', { content: [{ image: 3 }] }],
      [
        'an attachment by a number',
        { content: [{ attachment: 'a' }], attachments: { a: { src: 3 } } },
      ],
      ['a file to embed by a number', { content: ['x'], files: { a: { src: 3 } } }],
      [
        'an image of the dictionary by a number',
        { content: [{ image: 'logo' }], images: { logo: 3 } },
      ],
      // pdfmake lets every data: URL through; one that is not base64 is opened as a path.
      [
        'an image by a data: URL that is a path',
        { content: [{ image: 'data:/../../../etc/hostname' }] },
      ],
      [
        'an image of the dictionary by a data: URL that is a path',
        { content: [{ image: 'logo' }], images: { logo: 'data:/../etc/hostname' } },
      ],
      [
        'an image inside an SVG by a data: URL that is a path, with a named entity in it',
        {
          content: [
            {
              svg: '<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><image href="d&ensp;ata:/../etc/hostname" width="5" height="5"/></svg>',
            },
          ],
        },
      ],
      [
        'an attachment by a data: URL whose base64 is in capitals',
        { content: [{ attachment: { src: 'data:text/plain;BASE64,aGk=', name: 'a.txt' } }] },
      ],
      [
        'an attachment by a data: URL with a line break before its base64',
        { content: ['x'], files: { a: { src: 'data:\n;base64,aGk=' } } },
      ],
      [
        'an image inside an SVG by a data: URL that is a path, its letters as entities',
        {
          content: [
            {
              svg: '<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><image href="&#100;a ta:/../etc/hostname" width="5" height="5"/></svg>',
            },
          ],
        },
      ],
      [
        'an attachment by a data: URL with more after its base64',
        {
          content: [{ attachment: 'a' }],
          attachments: { a: { src: 'data:text/plain;base64,aGk=\n/etc' } },
        },
      ],
      [
        'an image inside an SVG by a data: URL that is a path',
        {
          content: [
            {
              svg: '<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><image href=" data:/../etc/hostname" width="5" height="5"/></svg>',
            },
          ],
        },
      ],
    ];

    /** Refused by pdfmake before anything is read: not a resource, but no PDF either. */
    const byPdfmake = new Set([
      'a font file of the job, as an image',
      'an image by a number',
      'an image of the dictionary by a number',
    ]);
    for (const [name, definition] of cases) {
      it(name, async () => {
        const refusal = await refusalOf(definition);
        expect(refusal).toMatchObject({ refused: byPdfmake.has(name) ? 'definition' : 'resource' });
      });
    }
  });

  it('refuses what pdfmake cannot lay out, with its reason', async () => {
    expect(await refusalOf({ content: [{ text: 'x', font: 'Nowhere' }] })).toMatchObject({
      refused: 'definition',
      detail: expect.stringContaining("Font 'Nowhere'") as string,
    });
    expect(await refusalOf('{ not json')).toMatchObject({ refused: 'definition' });
  });
});
