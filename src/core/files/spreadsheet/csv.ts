import { inertText, type Cell } from './cells';

/** Excel opens a CSV as UTF-8 only with this mark in front. */
const BYTE_ORDER_MARK = '\ufeff';

const quoted = (text: string): string =>
  /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

const pad = (value: number, length = 2): string => String(value).padStart(length, '0');

const textOf = (cell: Cell): string => {
  switch (cell.kind) {
    case 'empty':
      return '';
    case 'text':
      return quoted(inertText(cell.value));
    case 'digits':
      return cell.value;
    // The exact text: a CSV has no number type to round it to.
    case 'number':
      return cell.text;
    case 'boolean':
      return cell.value ? 'TRUE' : 'FALSE';
    case 'datetime': {
      const { year, month, day, hour, minute, second } = cell.wallClock;
      const date = `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
      return cell.dateOnly ? date : `${date} ${pad(hour)}:${pad(minute)}:${pad(second)}`;
    }
  }
};

/** One line of RFC 4180, with its CRLF. */
export const csvLine = (cells: readonly Cell[]): string => `${cells.map(textOf).join(',')}\r\n`;

/**
 * A CSV as bytes, pulled a page of rows at a time: nothing is read before the client asks for it,
 * and the whole file is never in memory.
 */
export const writeCsvStream = (
  headers: readonly string[],
  pages: AsyncIterable<readonly Cell[][]>,
): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();
  const iterator: AsyncIterator<readonly Cell[][], unknown> = pages[Symbol.asyncIterator]();
  let started = false;
  return new ReadableStream<Uint8Array>(
    {
      pull: async (controller): Promise<void> => {
        if (!started) {
          started = true;
          const header = headers.map((text) => ({ kind: 'text', value: text }) as const);
          controller.enqueue(encoder.encode(BYTE_ORDER_MARK + csvLine(header)));
          return;
        }
        const next = await iterator.next();
        if (next.done === true) controller.close();
        else controller.enqueue(encoder.encode(next.value.map(csvLine).join('')));
      },
      cancel: async (): Promise<void> => {
        await iterator.return?.();
      },
    },
    { highWaterMark: 0 },
  );
};
