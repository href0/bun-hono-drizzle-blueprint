import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeXlsx } from 'hucre/xlsx';
import { sampleZip, WORKBOOK_PARTS } from '../../../../test/helpers/sample-files';
import { JOBS } from '../job/jobs';
import { MAX_CELL_CHARACTERS, readXlsxJob, type ReadXlsxMessage } from './read-xlsx-job';

const folder = mkdtempSync(join(tmpdir(), 'read-xlsx-job-'));

/** What the job sends for `content`, read in this process. */
const messagesOf = async (
  content: Uint8Array,
  maxRows = 10,
  maxCells = 10,
): Promise<ReadXlsxMessage[]> => {
  const path = join(folder, `${crypto.randomUUID()}.xlsx`);
  await Bun.write(path, content);
  const messages: ReadXlsxMessage[] = [];
  await readXlsxJob([path, String(maxRows), String(maxCells)], (message) => {
    messages.push(message as ReadXlsxMessage);
    return Promise.resolve();
  });
  return messages;
};

describe('readXlsxJob (D136)', () => {
  it('is the job `read-xlsx`', () => {
    expect(JOBS['read-xlsx']).toBe(readXlsxJob);
  });

  it('sends each row of the first sheet with its index, a date marked as one, then the end', async () => {
    const content = await writeXlsx({
      sheets: [
        {
          name: 'First',
          rows: [['Name', 'Due'], ['a', new Date('2026-02-03T00:00:00Z')], [], [1, true]],
        },
        { name: 'Second', rows: [['never read']] },
      ],
    });
    expect(await messagesOf(content)).toEqual([
      { row: 0, cells: ['Name', 'Due'] },
      { row: 1, cells: ['a', { date: '2026-02-03T00:00:00.000Z' }] },
      { row: 3, cells: [1, true] },
      { end: true },
    ]);
  });

  it('leaves out rows of empty cells and spaces, which never count toward `maxRows`', async () => {
    const rows = [['Name'], [' '], [''], ['a'], ['   ', null], ['b']];
    const messages = await messagesOf(await writeXlsx({ sheets: [{ name: 'S', rows }] }), 3);
    expect(messages).toEqual([
      { row: 0, cells: ['Name'] },
      { row: 3, cells: ['a'] },
      { row: 5, cells: ['b'] },
      { end: true },
    ]);
  });

  it('sends the first `maxCells` cells of a row, so a long row stays one short line', async () => {
    const wide = Array.from({ length: 40 }, (_, index) => `c${String(index)}`);
    const messages = await messagesOf(
      await writeXlsx({ sheets: [{ name: 'S', rows: [wide] }] }),
      10,
      2,
    );
    expect(messages[0]).toEqual({ row: 0, cells: ['c0', 'c1'], beyond: 2 });
  });

  it('stops after `maxRows` rows', async () => {
    const rows = Array.from({ length: 50 }, (_, index) => [`row ${String(index)}`]);
    const messages = await messagesOf(await writeXlsx({ sheets: [{ name: 'S', rows }] }), 5);
    expect(messages.filter((message) => 'row' in message)).toHaveLength(5);
  });

  it('refuses what is not a workbook, and a cell longer than Excel holds', async () => {
    const [fake] = await messagesOf(sampleZip(WORKBOOK_PARTS));
    expect(fake).toMatchObject({ refused: 'unreadable' });
    expect((fake as { detail: string }).detail.length).toBeLessThanOrEqual(200);

    const long = await writeXlsx({
      sheets: [{ name: 'S', rows: [['Name'], ['x'.repeat(MAX_CELL_CHARACTERS + 1)]] }],
    });
    expect((await messagesOf(long)).at(-1)).toEqual({ refused: 'cell-too-long', row: 1 });
  });
});

process.on('beforeExit', () => {
  rmSync(folder, { recursive: true, force: true });
});
