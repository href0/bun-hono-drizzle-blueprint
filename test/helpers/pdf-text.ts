import type { extractText as ExtractText, getDocumentProxy as GetDocumentProxy } from 'unpdf';

/**
 * `drizzle-kit/api` (imported by the integration suite, `test/integration/setup.ts`) adds an
 * enumerable `Array.prototype.random`, and pdf.js refuses to load beside one. Made non-enumerable
 * before pdf.js loads: it still works for drizzle-kit, and `for…in` over an array skips it again.
 */
const hideEnumerableArrayAdditions = (): void => {
  for (const [key, descriptor] of Object.entries(
    Object.getOwnPropertyDescriptors(Array.prototype),
  )) {
    if (descriptor.enumerable === true) {
      Object.defineProperty(Array.prototype, key, { ...descriptor, enumerable: false });
    }
  }
};

let unpdf:
  { extractText: typeof ExtractText; getDocumentProxy: typeof GetDocumentProxy } | undefined;

/**
 * The text of each page of a PDF, read by another library than the one that wrote it (`unpdf`,
 * Mozilla's pdf.js), so a test checks what a reader shows, not only the bytes.
 */
export const pdfText = async (pdf: Uint8Array): Promise<string[]> => {
  if (unpdf === undefined) {
    hideEnumerableArrayAdditions();
    unpdf = await import('unpdf');
  }
  // pdf.js takes the bytes over: a copy keeps the caller's.
  const document = await unpdf.getDocumentProxy(pdf.slice());
  const { text } = await unpdf.extractText(document, { mergePages: false });
  return text;
};
