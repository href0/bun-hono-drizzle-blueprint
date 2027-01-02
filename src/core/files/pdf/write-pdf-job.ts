import fs from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  Alignment,
  Content,
  Margins,
  PageOrientation,
  PageSize,
  Style,
  StyleDictionary,
  TDocumentDefinitions,
  TDocumentInformation,
} from 'pdfmake/interfaces';
import type { Job } from '../job/job-process';

/**
 * A line at the top or foot of every page. `{page}` and `{pages}` in its text stand for the number
 * of the page and how many there are.
 */
interface PdfPageText {
  text: string;
  alignment?: Alignment;
  fontSize?: number;
  margin?: Margins;
}

/**
 * What a PDF holds, in pdfmake's own terms (D137), as data: it travels to the job as JSON, so a
 * function in it (a table layout of functions, a dynamic header) is dropped on the way. A table
 * repeats its first `headerRows` on every page it runs over. An image goes in as a `data:` URL:
 * a path or an address is refused (`writePdfJob` below). The font is Roboto.
 */
export interface PdfDefinition {
  content: Content;
  styles?: StyleDictionary;
  defaultStyle?: Style;
  pageSize?: PageSize;
  pageOrientation?: PageOrientation;
  pageMargins?: Margins;
  /** Title, author and so on, as the reader shows them. */
  info?: TDocumentInformation;
  /** The language of the text (`id`, `en-GB`), for readers that speak it aloud. */
  language?: string;
  header?: PdfPageText;
  footer?: PdfPageText;
}

/** Raw bytes of the PDF in one message: 64 KB of base64, a short line for the server to parse. */
export const PDF_CHUNK_BYTES = 48 * 1024;

/** What the job sends: the PDF in pieces of base64, then its end; or why it made none. */
export type WritePdfMessage =
  | { chunk: string }
  | { end: true; pages: number }
  | {
      /** `resource`: the definition points to a file or an address; `definition`: pdfmake refused it. */
      refused: 'resource' | 'definition';
      detail: string;
    };

/**
 * The fonts of every PDF: Roboto as the locked version of `pdfmake` brings it, read from its
 * package folder (in the image too), never downloaded. Latin, Greek, Cyrillic and Vietnamese.
 */
const fontFolder = fileURLToPath(
  new URL('./Roboto/', import.meta.resolve('pdfmake/fonts/Roboto.js')),
);

export const PDF_FONT_FILES = {
  normal: `${fontFolder}Roboto-Regular.ttf`,
  bold: `${fontFolder}Roboto-Medium.ttf`,
  italics: `${fontFolder}Roboto-Italic.ttf`,
  bolditalics: `${fontFolder}Roboto-MediumItalic.ttf`,
} as const;

/** pdfmake's default font family, the only one there is. */
const FONT_FAMILY = 'Roboto';

/** The only files pdfmake may open: its fonts. */
const FONT_FILES: ReadonlySet<string> = new Set(Object.values(PDF_FONT_FILES));

/** Both access policies of pdfmake throw an error that names them. */
const DENIED = /denied by resource access policy/;

/** `{page}` and `{pages}` of a header or footer, on each page. */
const pageText =
  (text: PdfPageText | undefined) =>
  (page: number, pages: number): Content =>
    text === undefined
      ? ''
      : {
          ...text,
          text: text.text.replaceAll('{page}', String(page)).replaceAll('{pages}', String(pages)),
        };

/**
 * pdfkit's own files: the colour profile of PDF/A and the metrics of its standard fonts. pdfkit is
 * pdfmake's, so it is found from pdfmake, as pdfmake finds it.
 */
export const PDFKIT_DATA = join(
  dirname(createRequire(import.meta.resolve('pdfmake')).resolve('pdfkit')),
  'data',
  sep,
);

/** A path as the file system reads it: a `file:` URL (pdfkit names its profile so) as its path. */
const pathOf = (path: unknown): string | undefined => {
  try {
    if (path instanceof URL || (typeof path === 'string' && path.startsWith('file:'))) {
      return fileURLToPath(path);
    }
  } catch {
    return undefined;
  }
  return typeof path === 'string' ? path : undefined;
};

/** What the job may read of the file system: its fonts, and pdfkit's own data (`..` resolved). */
export const mayRead = (path: unknown): boolean => {
  const plain = pathOf(path);
  if (plain === undefined) return false;
  return FONT_FILES.has(plain) || resolve(plain).startsWith(PDFKIT_DATA);
};

/** The message of pdfmake's own policies, so a refusal here is told apart in the same way. */
const denied = (path: unknown): Error =>
  new Error(`Access to local file denied by resource access policy: ${String(path)}`);

/** Every function of `node:fs` that reads a file, its metadata or a folder, by its path. */
const READERS = [
  'readFileSync',
  'readFile',
  'openSync',
  'open',
  'createReadStream',
  'statSync',
  'stat',
  'lstatSync',
  'lstat',
  'existsSync',
  'accessSync',
  'access',
  'readdirSync',
  'readdir',
  'readlinkSync',
  'readlink',
  'realpathSync',
  'realpath',
] as const;

const PROMISE_READERS = [
  'readFile',
  'open',
  'stat',
  'lstat',
  'access',
  'readdir',
  'readlink',
  'realpath',
] as const;

type Replaced = [target: Record<string, unknown>, name: string, original: unknown];

/**
 * Lets the job read nothing but `mayRead()` while pdfmake lays out, whatever the definition names
 * and however the libraries read it: pdfmake's policies check text only and let every `data:` URL
 * through, and pdfkit then opens anything else it is handed (a number as a file descriptor, a
 * `data:` URL that is not its base64 as a path). pdfmake and pdfkit read through the object of
 * `node:fs`, which is replaced here; `fetch` is refused too. Undone by the function it returns: in
 * a job's own process nothing else runs, and a test runs the job in its own.
 */
const guardReads = (): (() => void) => {
  const replaced: Replaced[] = [];
  const replace = (target: Record<string, unknown>, name: string, value: unknown): void => {
    replaced.push([target, name, target[name]]);
    target[name] = value;
  };
  const files = fs as unknown as Record<string, unknown>;
  const promises = fs.promises as unknown as Record<string, unknown>;
  for (const name of READERS) {
    const original = files[name] as (...args: unknown[]) => unknown;
    replace(files, name, (path: unknown, ...rest: unknown[]): unknown => {
      if (!mayRead(path)) throw denied(path);
      return original(path, ...rest);
    });
  }
  for (const name of PROMISE_READERS) {
    const original = promises[name] as (...args: unknown[]) => Promise<unknown>;
    replace(promises, name, (path: unknown, ...rest: unknown[]): Promise<unknown> =>
      mayRead(path) ? original(path, ...rest) : Promise.reject(denied(path)),
    );
  }
  replace(globalThis, 'fetch', (url: unknown): Promise<never> =>
    Promise.reject(new Error(`Access to URL denied by resource access policy: ${String(url)}`)),
  );
  return (): void => {
    for (const [target, name, original] of replaced.reverse()) target[name] = original;
  };
};

const refused = (reason: 'resource' | 'definition', err: unknown): WritePdfMessage => ({
  refused: reason,
  detail: (err instanceof Error ? err.message : String(err)).slice(0, 300),
});

/**
 * Runs in a job's own process (D136, D137): makes the PDF of the definition in the JSON file at
 * `args[0]` with `pdfmake`, and sends it in pieces of base64, then its end. It opens no file but
 * its fonts and pdfkit's data, and no address (pdfmake's policies, then `guardReads()`): an
 * image, an attachment or an SVG that points to one is refused, not followed. An image of its
 * own goes in the definition as a `data:` URL.
 */
export const writePdfJob: Job = async ([definitionPath], emit) => {
  const send = (message: WritePdfMessage): Promise<void> => emit(message);
  // Loaded here, not by every job of the runner.
  const { default: pdfmake } = await import('pdfmake');
  pdfmake.setFonts({ [FONT_FAMILY]: PDF_FONT_FILES });
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy((path) => FONT_FILES.has(path));

  let pages = 0;
  let pdf: Buffer;
  try {
    const definition = (await Bun.file(definitionPath).json()) as PdfDefinition;
    const header = pageText(definition.header);
    const footer = pageText(definition.footer);
    const document: TDocumentDefinitions = {
      ...definition,
      header,
      footer: (page, count) => {
        pages = count;
        return footer(page, count);
      },
    };
    const unguard = guardReads();
    try {
      pdf = await pdfmake.createPdf(document).getBuffer();
    } finally {
      unguard();
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '';
    await send(refused(DENIED.test(message) ? 'resource' : 'definition', err));
    return;
  }
  for (let at = 0; at < pdf.length; at += PDF_CHUNK_BYTES) {
    await send({ chunk: pdf.subarray(at, at + PDF_CHUNK_BYTES).toString('base64') });
  }
  await send({ end: true, pages });
};
