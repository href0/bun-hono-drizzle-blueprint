import { describe, expect, it } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeXlsx } from 'hucre/xlsx';
import { JobFailure, JobRunner } from '../../src/core/files/job/job-runner';
import { canReadProcessMemory } from '../../src/core/files/job/process-memory';
import { workbookBomb } from '../helpers/sample-files';

/**
 * The job runner where production runs it (D136): the CI job `docker` mounts `test/` into the
 * production image (Alpine) and runs this file there, with the packages of production only. Runs
 * in `bun test` on a developer machine too.
 */

const MB = 1024 * 1024;

const runner = new JobRunner({
  concurrency: 1,
  queueLength: 0,
  timeoutMs: 20_000,
  maxMemoryBytes: 256 * MB,
});

const onDisk = async (content: Uint8Array): Promise<string> => {
  const path = join(tmpdir(), `jobs-in-image-${crypto.randomUUID()}.xlsx`);
  await Bun.write(path, content);
  return path;
};

describe('jobs in the production image (D136)', () => {
  it.skipIf(process.platform !== 'linux')('Linux tells the memory of a job', () => {
    expect(canReadProcessMemory()).toBe(true);
  });

  it('a workbook is read in a process of its own', async () => {
    const path = await onDisk(
      await writeXlsx({ sheets: [{ name: 'S', rows: [['Name'], ['a']] }] }),
    );
    const messages: unknown[] = [];
    await runner.run({
      job: 'read-xlsx',
      args: [path, '10', '10'],
      maxOutputBytes: MB,
      onMessage: (message) => messages.push(message),
    });
    expect(messages).toEqual([
      { row: 0, cells: ['Name'] },
      { row: 1, cells: ['a'] },
      { end: true },
    ]);
  });

  it('a PDF is laid out in a process of its own, with the fonts of the image', async () => {
    const path = join(tmpdir(), `jobs-in-image-${crypto.randomUUID()}.json`);
    await Bun.write(path, JSON.stringify({ content: 'Pesanan Заказ', compress: false }));
    const messages: Record<string, unknown>[] = [];
    await runner.run({
      job: 'write-pdf',
      args: [path],
      maxOutputBytes: 4 * MB,
      onMessage: (message) => messages.push(message as Record<string, unknown>),
    });
    expect(messages.at(-1)).toEqual({ end: true, pages: 1 });
    const pdf = Buffer.concat(
      messages.slice(0, -1).map(({ chunk }) => Buffer.from(String(chunk), 'base64')),
    ).toString('latin1');
    expect(pdf.startsWith('%PDF-')).toBe(true);
    // Its font is embedded, read from the pdfmake of the image (the subset is named after it).
    expect(pdf).toMatch(/\/BaseFont \/[A-Z]{6}\+Roboto-Regular/);
  });

  it('a PDF opens no file of the image that its definition names', async () => {
    // pdfmake lets every data: URL through and pdfkit opens one that is not base64 as a path: only
    // the guard of the job, which replaces the readers pdfkit calls, refuses it. This proves it
    // holds with the packages of the image, not only with those of a developer machine.
    const path = join(tmpdir(), `jobs-in-image-${crypto.randomUUID()}.json`);
    await Bun.write(path, JSON.stringify({ content: [{ image: 'data:/../../../etc/hostname' }] }));
    const messages: Record<string, unknown>[] = [];
    await runner.run({
      job: 'write-pdf',
      args: [path],
      maxOutputBytes: MB,
      onMessage: (message) => messages.push(message as Record<string, unknown>),
    });
    expect(messages).toEqual([{ refused: 'resource', detail: expect.any(String) as string }]);
  });

  it.skipIf(process.platform !== 'linux')(
    'the malicious workbook is killed at its memory limit, not at its time',
    async () => {
      const path = await onDisk(await workbookBomb(['Name']));
      const ended = await runner
        .run({
          job: 'read-xlsx',
          args: [path, '10', '10'],
          maxOutputBytes: MB,
          onMessage: () => undefined,
        })
        .then(
          () => 'done',
          (err: unknown) => (err instanceof JobFailure ? err.reason : String(err)),
        );
      expect(ended).toBe('memory');
    },
  );
});
