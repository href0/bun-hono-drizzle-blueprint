import { beforeAll, describe, expect, it } from 'bun:test';
import readXlsxFile from 'read-excel-file/node';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/core/security/jwt';
import { db } from '../../src/database/connection';
import { projectTasks } from '../../src/database/schema';
import { UsersRepository } from '../../src/modules/users/users.repository';
import { asActor, unique } from '../helpers/integration';

/**
 * Example module — the tasks of a project as Excel or CSV (wave 4 step 4, D135), through
 * createApp() on a real PostgreSQL. The body is read after the handler returned, as a server sends
 * it: the scope of the owner (D107) must still hold for every page.
 * Removed with the projects, or with the files, by `bun run setup <name>`.
 */

const app = createApp({
  permissionLookup: () => Promise.resolve({ superAdmin: true, permissions: [] }),
});

const signUp = async () => {
  const user = await asActor(() =>
    new UsersRepository().create({
      email: `${unique('export')}@example.com`,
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

describe('exporting the tasks of a project', () => {
  let ada: Awaited<ReturnType<typeof signUp>>;
  let bob: Awaited<ReturnType<typeof signUp>>;
  let project: string;

  beforeAll(async () => {
    ada = await signUp();
    bob = await signUp();
    const created = await ada.request('/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: unique('export') }),
    });
    project = ((await created.json()) as { data: { id: string } }).data.id;
    // More than one page of an export (1000 rows), in one statement.
    await db.insert(projectTasks).values(
      Array.from({ length: 1002 }, (_, index) => ({
        projectId: project,
        name:
          index === 1001
            ? '=HYPERLINK("http://example.com")'
            : `Tugas ${String(index).padStart(4, '0')}`,
        createdBy: `user:${ada.id}`,
        updatedBy: `user:${ada.id}`,
      })),
    );
  });

  it('every row as XLSX, newest first, read back by another library', async () => {
    const res = await ada.request(`/projects/${project}/tasks/export?timezone=Asia/Jakarta`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(res.headers.get('Content-Disposition')).toStartWith(
      'attachment; filename="project-tasks.xlsx"',
    );
    const [sheet] = await readXlsxFile(Buffer.from(await res.arrayBuffer()));
    expect(sheet.data[0]).toEqual(['ID', 'Name', 'Created at', 'Updated at']);
    expect(sheet.data).toHaveLength(1 + 1002);
    const names = sheet.data.slice(1).map((row) => row[1]);
    expect(new Set(names).size).toBe(1002);
    expect(names).toContain('=HYPERLINK("http://example.com")');
    expect(sheet.data[1][2]).toBeInstanceOf(Date);
  });

  it('the filters of the list, as CSV', async () => {
    const res = await ada.request(`/projects/${project}/tasks/export?format=csv&q=tugas 000`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
    const lines = text.trimEnd().split('\r\n');
    expect(lines[0]).toBe('\ufeffID,Name,Created at,Updated at');
    expect(
      lines
        .slice(1)
        .map((line) => line.split(',')[1])
        .sort(),
    ).toEqual(Array.from({ length: 10 }, (_, index) => `Tugas 000${String(index)}`));
  });

  it('the project of somebody else is a 404, and a wrong query a 400, as JSON', async () => {
    const theirs = await bob.request(`/projects/${project}/tasks/export`);
    expect(theirs.status).toBe(404);
    expect(theirs.headers.get('Content-Type')).toStartWith('application/json');
    for (const query of ['format=pdf', 'timezone=%2B07:00', 'page=2']) {
      expect((await ada.request(`/projects/${project}/tasks/export?${query}`)).status).toBe(400);
    }
  });
});
