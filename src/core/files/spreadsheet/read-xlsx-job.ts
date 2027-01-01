import { streamXlsxRows, type StreamRow } from 'hucre/xlsx';
import type { Job } from '../job/job-process';

/** The most characters Excel itself puts in a cell: a longer one was not made by Excel. */
export const MAX_CELL_CHARACTERS = 32_767;

/** A cell as it travels from the job to the server: JSON, with a date marked as one. */
export type SentCell = string | number | boolean | null | { date: string };

/** What the job sends: every row, then the end; or why it stopped. */
export type ReadXlsxMessage =
  | {
      row: number;
      cells: SentCell[];
      /** The first cell past the ones sent that holds something: written beside the template. */
      beyond?: number;
    }
  | { end: true }
  | { refused: 'unreadable' | 'cell-too-long'; row?: number; detail?: string };

const sent = (value: StreamRow['values'][number]): SentCell => {
  if (value instanceof Date) return { date: value.toISOString() };
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  return value;
};

const tooLong = (cell: SentCell): boolean =>
  typeof cell === 'string' && cell.length > MAX_CELL_CHARACTERS;

/** Nothing but spaces, or nothing at all: no row of data, whatever the file says. */
export const isEmptyCell = (cell: SentCell): boolean =>
  cell === null || (typeof cell === 'string' && cell.trim() === '');

/**
 * Runs in a job's own process (D136): sends the rows of the first sheet of the workbook at
 * `args[0]` that hold something, at most `args[1]` of them, and of each the first `args[2]` cells
 * with the place of anything written after them: one message each, and nothing else. A row of
 * empty cells is left out, so it never counts. It only reads; what the rows mean is checked by the
 * server.
 */
export const readXlsxJob: Job = async ([path, maxRows, maxCells], emit) => {
  const send = (message: ReadXlsxMessage): Promise<void> => emit(message);
  let sentRows = 0;
  try {
    const rows = streamXlsxRows(await Bun.file(path).bytes(), { sheet: 0 });
    for await (const { index, values } of rows) {
      const all = values.map(sent);
      if (all.every(isEmptyCell)) continue;
      if (all.some(tooLong)) {
        await send({ refused: 'cell-too-long', row: index });
        return;
      }
      const cells = all.slice(0, Number(maxCells));
      // Only where it is, not what: the server names the cell, and a long row stays a short line.
      const beyond = all.findIndex((cell, at) => at >= cells.length && !isEmptyCell(cell));
      await send(beyond === -1 ? { row: index, cells } : { row: index, cells, beyond });
      sentRows += 1;
      // The server knows there are too many; the rest is never read.
      if (sentRows >= Number(maxRows)) break;
    }
  } catch (err: unknown) {
    // Not a workbook after all, damaged, or protected by a password: for the log of the server.
    const detail = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 200) : undefined;
    await send({ refused: 'unreadable', detail });
    return;
  }
  await send({ end: true });
};
