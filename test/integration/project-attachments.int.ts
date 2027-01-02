import { beforeAll, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createApp } from '../../src/app';
import { fileStorage } from '../../src/core/files';
import { signAccessToken } from '../../src/core/security/jwt';
import { db } from '../../src/database/connection';
import { purgeUnusedFiles } from '../../src/database/files/purge-files';
import { files, projectAttachments } from '../../src/database/schema';
import { UsersRepository } from '../../src/modules/users/users.repository';
import { nowInstant } from '../../src/utils/datetime.util';
import { asActor, unique } from '../helpers/integration';
import { samplePdf } from '../helpers/sample-files';

/**
 * Example module — a file uploaded with `POST /files` and attached to a project (D130, D131, D138),
 * through createApp() on a real PostgreSQL. Both users hold every permission: what separates them is
 * who uploaded the file and who owns the project.
 * Removed with the projects, or with the files, by `bun run setup <name>`.
 */

interface Answer {
  status: number;
  data: Record<string, unknown> & { id: string };
  list: { id: string }[];
  code: string | undefined;
}

const app = createApp({
  permissionLookup: () => Promise.resolve({ superAdmin: true, permissions: [] }),
});

const signUp = async () => {
  const user = await asActor(() =>
    new UsersRepository().create({
      email: `${unique('attachments')}@example.com`,
      fullName: 'Project Owner',
      passwordHash: 'not-a-real-hash',
    }),
  );
  const { token } = await signAccessToken({ userId: user.id });
  const send = async (
    path: string,
    init: {
      method: string;
      body?: string | Uint8Array<ArrayBuffer>;
      headers?: Record<string, string>;
    },
  ): Promise<Answer> => {
    const res = await app.request(`/api/v1${path}`, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    });
    const json = (await res.json()) as { data: unknown; error?: { code: string } };
    return {
      status: res.status,
      data: json.data as Answer['data'],
      list: json.data as Answer['list'],
      code: json.error?.code,
    };
  };
  return {
    raw: async (path: string) =>
      app.request(`/api/v1${path}`, { headers: { Authorization: `Bearer ${token}` } }),
    call: (method: string, path: string, body?: unknown) =>
      send(path, {
        method,
        ...(body === undefined
          ? {}
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      }),
    upload: async (name = 'laporan.pdf'): Promise<string> => {
      const stored = await send(`/files?file_name=${name}`, {
        method: 'POST',
        body: new Uint8Array(samplePdf()),
      });
      expect(stored.status).toBe(201);
      return stored.data.id;
    },
  };
};
type Caller = Awaited<ReturnType<typeof signUp>>;

const fileRow = async (id: string) => (await db.select().from(files).where(eq(files.id, id))).at(0);

describe('files attached to a project (D131)', () => {
  let ada: Caller;
  let bob: Caller;
  let project: string;

  beforeAll(async () => {
    ada = await signUp();
    bob = await signUp();
    project = (await ada.call('POST', '/projects', { name: unique('files') })).data.id;
  });
  const attach = (caller: Caller, fileId: string, to = project): Promise<Answer> =>
    caller.call('POST', `/projects/${to}/attachments`, { file_id: fileId });

  it('an upload is stored, attached and listed with what is known about it', async () => {
    const file = await ada.upload('gambar.pdf');
    const row = await fileRow(file);
    expect(row).toMatchObject({ attachedAt: null, contentType: 'application/pdf' });
    expect((await fileStorage.open(row?.storageKey ?? ''))?.size).toBe(samplePdf().length);

    const attached = await attach(ada, file);
    expect(attached.status).toBe(201);
    expect(attached.data).toMatchObject({
      project_id: project,
      file_id: file,
      original_name: 'gambar.pdf',
      size_bytes: samplePdf().length,
    });
    expect((await fileRow(file))?.attachedAt).not.toBeNull();
    expect((await ada.call('GET', `/project-attachments/${attached.data.id}`)).status).toBe(200);
    const list = await ada.call('GET', `/projects/${project}/attachments`);
    expect(list.list.map(({ id }) => id)).toContain(attached.data.id);
  });

  it('the file of somebody else is a 404, a file that is used a 409', async () => {
    const bobs = await bob.upload();
    expect((await attach(ada, bobs)).status).toBe(404);
    expect((await fileRow(bobs))?.attachedAt).toBeNull();
    expect((await attach(ada, crypto.randomUUID())).status).toBe(404);

    const own = await ada.upload();
    expect((await attach(ada, own)).status).toBe(201);
    const again = await attach(ada, own);
    expect([again.status, again.code]).toEqual([409, 'ERR_FILE_ALREADY_ATTACHED']);
  });

  it('a project that is a 404 leaves the file free for another', async () => {
    const file = await bob.upload();
    expect((await attach(bob, file)).status).toBe(404);
    expect((await fileRow(file))?.attachedAt).toBeNull();
    const own = (await bob.call('POST', '/projects', { name: unique('bob') })).data.id;
    expect((await attach(bob, file, own)).status).toBe(201);
  });

  it('of many that take one file at the same moment, one gets it', async () => {
    const file = await ada.upload();
    const answers = await Promise.all(Array.from({ length: 8 }, () => attach(ada, file)));
    expect(answers.map(({ status }) => status).sort()).toEqual([201, ...Array(7).fill(409)]);
    const rows = await db
      .select()
      .from(projectAttachments)
      .where(eq(projectAttachments.fileId, file));
    expect(rows).toHaveLength(1);
  });

  it('its owner downloads it and makes a link that needs no token; another user gets a 404', async () => {
    const { id } = (await attach(ada, await ada.upload('laporan.pdf'))).data;
    const content = await ada.raw(`/project-attachments/${id}/content`);
    expect(content.status).toBe(200);
    expect(Buffer.from(await content.arrayBuffer()).equals(samplePdf())).toBe(true);

    const made = await ada.call('POST', `/project-attachments/${id}/link?disposition=inline`);
    expect(made.status).toBe(200);
    const opened = await app.request(String(made.data['url']));
    expect(opened.headers.get('Content-Disposition')).toStartWith('inline; filename="laporan.pdf"');
    expect(Buffer.from(await opened.arrayBuffer()).equals(samplePdf())).toBe(true);

    expect((await bob.raw(`/project-attachments/${id}/content`)).status).toBe(404);
    expect((await bob.call('POST', `/project-attachments/${id}/link`)).status).toBe(404);
    // A deleted attachment opens no more, and a purge leaves its file for the day it comes back.
    await ada.call('DELETE', `/project-attachments/${id}`);
    expect((await ada.raw(`/project-attachments/${id}/content`)).status).toBe(404);
    await purgeUnusedFiles(fileStorage, 1, { now: nowInstant().add({ hours: 48 }) });
    await ada.call('POST', `/project-attachments/${id}/restore`);
    expect((await ada.raw(`/project-attachments/${id}/content`)).status).toBe(200);
  });

  it('the files of a deleted project open no more, for its owner too, until it comes back', async () => {
    const own = (await ada.call('POST', '/projects', { name: unique('files') })).data.id;
    const { id } = (await attach(ada, await ada.upload(), own)).data;
    expect((await ada.call('DELETE', `/projects/${own}`)).status).toBe(200);
    expect((await ada.raw(`/project-attachments/${id}/content`)).status).toBe(404);
    expect((await ada.call('POST', `/project-attachments/${id}/link`)).status).toBe(404);
    expect((await ada.call('POST', `/projects/${own}/restore`)).status).toBe(200);
    expect((await ada.raw(`/project-attachments/${id}/content`)).status).toBe(200);
  });

  it('another user gets a 404 on every route; a deleted attachment keeps its file and comes back', async () => {
    const file = await ada.upload();
    const { id } = (await attach(ada, file)).data;
    for (const [method, path] of [
      ['GET', `/projects/${project}/attachments`],
      ['GET', `/project-attachments/${id}`],
      ['DELETE', `/project-attachments/${id}`],
    ] as const) {
      expect([path, (await bob.call(method, path)).status]).toEqual([path, 404]);
    }

    expect((await ada.call('DELETE', `/project-attachments/${id}`)).status).toBe(200);
    expect((await ada.call('GET', `/project-attachments/${id}`)).status).toBe(404);
    expect((await attach(ada, file)).status).toBe(409);
    expect((await bob.call('POST', `/project-attachments/${id}/restore`)).status).toBe(404);
    const restored = await ada.call('POST', `/project-attachments/${id}/restore`);
    expect(restored.data).toMatchObject({ id, file_id: file });
  });
});
