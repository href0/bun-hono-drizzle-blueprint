import { afterAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  sampleJpeg,
  samplePdf,
  samplePng,
  sampleWebp,
  sampleZip,
  WORKBOOK_PARTS,
} from '../../../../test/helpers/sample-files';
import { detectFileType } from './file-type';

const folder = mkdtempSync(join(tmpdir(), 'file-type-'));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

const typeOf = async (content: Uint8Array | string): Promise<string | undefined> => {
  const path = join(folder, crypto.randomUUID());
  await Bun.write(path, content);
  return detectFileType(path);
};

describe('detectFileType (D133)', () => {
  it('knows the accepted types by their content', async () => {
    expect(await typeOf(await sampleJpeg(4, 4))).toBe('jpeg');
    expect(await typeOf(samplePng(4, 4))).toBe('png');
    expect(await typeOf(await sampleWebp(4, 4))).toBe('webp');
    expect(await typeOf(samplePdf())).toBe('pdf');
    expect(await typeOf(sampleZip(WORKBOOK_PARTS))).toBe('xlsx');
    expect(await typeOf(sampleZip(WORKBOOK_PARTS, 'a comment after the list'))).toBe('xlsx');
  });

  it.each([
    ['nothing', ''],
    ['one byte', 'P'],
    ['HTML', '<!doctype html><script>alert(1)</script>'],
    ['SVG', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['GIF', 'GIF89a.............'],
    ['a PDF header that is not at the start', '<html>%PDF-1.7'],
    ['RIFF that is not WebP', 'RIFF....WAVEfmt '],
  ])('refuses %s', async (_title, content) => {
    expect(await typeOf(content)).toBeUndefined();
  });

  it('refuses every other ZIP file, and a workbook with macros', async () => {
    for (const names of [
      [],
      ['readme.txt'],
      ['[Content_Types].xml', 'word/document.xml'],
      ['xl/workbook.xml'],
      [...WORKBOOK_PARTS, 'xl/vbaProject.bin'],
    ]) {
      expect(await typeOf(sampleZip(names))).toBeUndefined();
    }
  });

  it('refuses a ZIP file whose list is cut off, missing or lies about its place', async () => {
    const whole = sampleZip(WORKBOOK_PARTS);
    const lying = Buffer.from(whole);
    lying.writeUInt32LE(0xfffffff0, whole.length - 22 + 16);
    const huge = Buffer.from(whole);
    huge.writeUInt32LE(0x7fffffff, whole.length - 22 + 12);
    for (const content of [whole.subarray(0, -30), whole.subarray(0, 40), lying, huge]) {
      expect(await typeOf(content)).toBeUndefined();
    }
  });
});
