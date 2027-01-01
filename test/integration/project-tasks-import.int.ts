import { beforeAll, describe, expect, it } from 'bun:test';
import { openXlsx, saveXlsx, writeXlsx, type CellValue } from 'hucre/xlsx';
import readXlsxFile from 'read-excel-file/node';
import { createApp } from '../../src/app';
import { httpConfig, uploadConfig } from '../../src/config';
import { signAccessToken } from '../../src/core/security/jwt';
import { UsersRepository } from '../../src/modules/users/users.repository';
import { asActor, unique } from '../helpers/integration';
import { samplePng, workbookBomb } from '../helpers/sample-files';

/**
 * Example module — tasks of a project from an Excel workbook (wave 4 step 5, D136), through
 * createApp() on a real PostgreSQL: the template of the route, filled in and sent back, read by a
 * job in its own process, every row or none.
 * Removed with the projects, or with the files, by `bun run setup <name>`.
 */

const app = createApp({
  permissionLookup: () => Promise.resolve({ superAdmin: true, permissions: [] }),
});

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const signUp = async () => {
  const user = await asActor(() =>
    new UsersRepository().create({
      email: `${unique('import')}@example.com`,
      fullName: 'Project Owner',
      passwordHash: 'not-a-real-hash',
    }),
  );
  const { token } = await signAccessToken({ userId: user.id });
  const request = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return app.request(`/api/v1${path}`, { ...init, headers });
  };
  return { id: user.id, request };
};

type Client = Awaited<ReturnType<typeof signUp>>;

const bytesOf = async (res: Response): Promise<Uint8Array> =>
  new Uint8Array(await res.arrayBuffer());

const sendWorkbook = (client: Client, project: string, body: Uint8Array) =>
  client.request(`/projects/${project}/tasks/import`, {
    method: 'POST',
    headers: { 'Content-Type': XLSX },
    body: new Blob([body as Uint8Array<ArrayBuffer>]),
  });

const taskCount = async (client: Client, project: string): Promise<number> => {
  const res = await client.request(`/projects/${project}/tasks?per_page=1`);
  return ((await res.json()) as { meta: { total_items: number } }).meta.total_items;
};

describe('importing the tasks of a project', () => {
  let ada: Client;
  let bob: Client;
  let project: string;
  let template: Uint8Array;

  /** The template of the route, filled in below its header. */
  const filled = async (rows: CellValue[][]): Promise<Uint8Array> => {
    const workbook = await openXlsx(template);
    workbook.sheets[0].rows.push(...rows);
    return saveXlsx(workbook);
  };

  beforeAll(async () => {
    ada = await signUp();
    bob = await signUp();
    const created = await ada.request('/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: unique('import') }),
    });
    project = ((await created.json()) as { data: { id: string } }).data.id;
  });

  it('the template is an XLSX of the header, read back by another library', async () => {
    const res = await ada.request(`/projects/${project}/tasks/import/template`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe(XLSX);
    expect(res.headers.get('Content-Disposition')).toStartWith(
      'attachment; filename="project-tasks-import.xlsx"',
    );
    template = await bytesOf(res);
    const [sheet] = await readXlsxFile(Buffer.from(template));
    expect(sheet.data).toEqual([['Name']]);
  });

  it('the template, filled in and sent back, is taken as it is: every row stored', async () => {
    const res = await sendWorkbook(ada, project, await filled([['Tugas 1'], ['Tugas 2'], [42]]));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ data: { count: 3 } });
    const list = await ada.request(`/projects/${project}/tasks?sort=name`);
    const names = ((await list.json()) as { data: { name: string }[] }).data.map(
      ({ name }) => name,
    );
    expect(names.sort()).toEqual(['42', 'Tugas 1', 'Tugas 2']);
  });

  it('a workbook larger than the body limit of other requests is read: the route has its own (D134)', async () => {
    // Random names barely compress, so the workbook is as large as its text.
    const rows = Array.from({ length: 8000 }, () => [
      Buffer.from(crypto.getRandomValues(new Uint8Array(150))).toString('base64'),
    ]);
    const workbook = await filled(rows);
    expect(workbook.byteLength).toBeGreaterThan(httpConfig.HTTP_BODY_LIMIT_BYTES);
    expect(workbook.byteLength).toBeLessThan(uploadConfig.maxBytes);
    const res = await sendWorkbook(ada, project, workbook);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ data: { count: 8000 } });
  });

  it('one wrong row names its cell, and nothing of the workbook is stored', async () => {
    const before = await taskCount(ada, project);
    const res = await sendWorkbook(
      ada,
      project,
      await filled([['Tugas 3'], ['x'.repeat(256)], ['Tugas 4'], ['y'.repeat(300)]]),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      error: { code: string; details: { field: string; message: string }[] };
    };
    expect(body.error.code).toBe('ERR_FILE_IMPORT_INVALID_ROWS');
    expect(body.error.details.map(({ field }) => field)).toEqual(['A3', 'A5']);
    expect(body.error.details[0].message).toStartWith('Name: ');
    expect(await taskCount(ada, project)).toBe(before);
  });

  it('another workbook, a picture, or a project of somebody else is refused before anything is stored', async () => {
    const before = await taskCount(ada, project);
    const wrongHeader = await writeXlsx({ sheets: [{ name: 'Tasks', rows: [['Nama'], ['a']] }] });
    const header = await sendWorkbook(ada, project, wrongHeader);
    expect(header.status).toBe(400);
    expect(((await header.json()) as { error: { code: string } }).error.code).toBe(
      'ERR_FILE_IMPORT_HEADERS_MISMATCH',
    );

    const picture = await sendWorkbook(ada, project, samplePng(8, 8));
    expect(picture.status).toBe(400);
    expect(((await picture.json()) as { error: { code: string } }).error.code).toBe(
      'ERR_FILE_IMPORT_NOT_WORKBOOK',
    );

    expect((await sendWorkbook(bob, project, await filled([['Bob']]))).status).toBe(404);
    expect((await bob.request(`/projects/${project}/tasks/import/template`)).status).toBe(404);
    expect(await taskCount(ada, project)).toBe(before);
  });

  it('the malicious workbook is a 400 at the memory limit, and the server answers meanwhile', async () => {
    const importing = sendWorkbook(ada, project, await workbookBomb(['Name']));
    await Bun.sleep(50);
    const started = performance.now();
    const meanwhile = await ada.request(`/projects/${project}/tasks?per_page=1`);
    expect(meanwhile.status).toBe(200);
    expect(performance.now() - started).toBeLessThan(500);

    const res = await importing;
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'ERR_FILE_IMPORT_UNREADABLE',
    );
  });
});
