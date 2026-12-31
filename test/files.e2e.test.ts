/**
 * Uploading a file through createApp(): the pipeline, the guard, the limits and the check of the
 * content are real, the storage is a folder of the hermetic tests; only the row is a stub.
 * With a real server and PostgreSQL: test/integration/files.int.ts.
 */
import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import { appConfig, httpConfig, uploadConfig } from '../src/config';
import { FILE_ERRORS, fileStorage, newStorageKey } from '../src/core/files';
import { imageQueue } from '../src/core/files/upload/image-queue';
import { filesRepository } from '../src/database/files/files.repository';
import type { StoredFile } from '../src/database/schema';
import { authorize, createTestApp } from './helpers/authorized-app';
import { inPieces, sampleJpeg, samplePdf } from './helpers/sample-files';
import { HERMETIC_ENV } from './setup/hermetic-env';

const AT = Temporal.Instant.from('2026-12-27T03:00:00Z');
const UPLOAD = `${appConfig.API_BASE_PATH}/v1/files`;

describe('POST /files — E2E contract (D130, D133, D134)', () => {
  let app: Hono;
  let create: ReturnType<typeof spyOn>;
  let markStored: ReturnType<typeof spyOn>;

  beforeAll(async () => {
    let row: StoredFile;
    create = spyOn(filesRepository, 'create').mockImplementation(
      async (input) =>
        (row = {
          ...input,
          id: '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e',
          storedAt: null,
          attachedAt: null,
          ownerId: '0192f1d0-0000-7000-8000-00000000a11c',
          createdAt: AT,
          updatedAt: AT,
          createdBy: 'system',
          updatedBy: 'system',
          deletedAt: null,
        }),
    );
    markStored = spyOn(filesRepository, 'markStored').mockImplementation(async () => ({
      ...row,
      storedAt: AT,
    }));
    app = await authorize(createTestApp(), ['files.create']);
  });
  afterAll(() => {
    create.mockRestore();
    markStored.mockRestore();
    rmSync(HERMETIC_ENV.FILES_DISK_PATH, { recursive: true, force: true });
  });

  const upload = async (
    content: Uint8Array | string,
    {
      name = 'laporan.pdf',
      type = 'application/octet-stream',
      declared = true,
      signal = new AbortController().signal,
    } = {},
  ) => {
    const bytes = typeof content === 'string' ? Buffer.from(content) : content;
    const res = await app.request(`${UPLOAD}?file_name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: {
        'Content-Type': type,
        ...(declared ? { 'Content-Length': String(bytes.length) } : {}),
      },
      body: declared ? new Uint8Array(bytes) : inPieces(bytes),
      duplex: 'half',
      signal,
    } as RequestInit);
    const body = (await res.json()) as {
      data: Record<string, unknown>;
      message: string;
      error?: { code: string };
    };
    return { status: res.status, body, code: body.error?.code, headers: res.headers };
  };

  it('answers 201 with what the content is, and stores it', async () => {
    const { status, body } = await upload(samplePdf(), { name: ' laporan "akhir" é.pdf ' });
    expect(status).toBe(201);
    expect(body.data).toEqual({
      id: '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e',
      original_name: 'laporan "akhir" é.pdf',
      content_type: 'application/pdf',
      size_bytes: samplePdf().length,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
      created_at: '2026-12-27T03:00:00.000Z',
    });
    const { storageKey } = create.mock.calls.at(-1)?.[0] as { storageKey: string };
    expect((await fileStorage.open(storageKey))?.size).toBe(samplePdf().length);
  });

  it('HTML is refused whatever it is called, and the answer names what is accepted', async () => {
    for (const options of [{ name: 'foto.jpg' }, { type: 'image/jpeg' }]) {
      const { status, code, body } = await upload('<script>alert(1)</script>', options);
      expect([status, code]).toEqual([400, 'ERR_FILE_TYPE_UNSUPPORTED']);
      expect(body.message).toContain('JPEG, PNG, WebP, PDF');
    }
  });

  it('a photo called .pdf is a photo', async () => {
    const { body } = await upload(await sampleJpeg(8, 8), { name: 'x.pdf' });
    expect(body.data['content_type']).toBe('image/jpeg');
  });

  it('takes more than the general limit, up to its own; no other route does', async () => {
    const general = httpConfig.HTTP_BODY_LIMIT_BYTES;
    for (const declared of [true, false]) {
      expect((await upload(samplePdf(general + 1), { declared })).status).toBe(201);
      const tooLong = await upload(samplePdf(uploadConfig.maxBytes), { declared });
      expect([tooLong.status, tooLong.code]).toEqual([413, 'ERR_PAYLOAD_TOO_LARGE']);
    }
    const login = await app.request(`${appConfig.API_BASE_PATH}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(general + 1) },
      body: 'x'.repeat(general + 1),
    });
    expect(login.status).toBe(413);
  });

  it('a full line of images is a 503 that says when to try again; who leaves makes room', async () => {
    const photo = await sampleJpeg(8, 8);
    const gate = Promise.withResolvers<undefined>();
    // One place in the line is left.
    const busy = Array.from({ length: 21 }, () => imageQueue.run(() => gate.promise));

    try {
      for (const declared of [true, false]) {
        const client = new AbortController();
        const last = upload(photo, { declared, signal: client.signal });
        await Bun.sleep(100);
        const refused = await upload(photo);
        expect([refused.status, refused.code]).toEqual([503, 'ERR_FILE_IMAGES_BUSY']);
        expect(refused.headers.get('Retry-After')).toBe('5');
        client.abort();
        expect((await last).code).toBe('ERR_FILE_UPLOAD_INCOMPLETE');
      }
    } finally {
      // Or every image test after this one waits for good.
      gate.resolve(undefined);
      await Promise.all(busy);
    }
    expect((await upload(photo)).status).toBe(201);
  });

  it('needs a name that can be shown', async () => {
    for (const name of ['', '  ', 'a\nb.pdf', 'a\0b', 'gpj.\u202Efdp', 'x'.repeat(256)]) {
      expect([name, (await upload(samplePdf(), { name })).status]).toEqual([name, 400]);
    }
  });

  it('needs the permission files.create, and a user', async () => {
    const denied = await authorize(createTestApp(), []);
    const send = { method: 'POST', body: new Uint8Array(samplePdf()) };
    expect((await denied.request(`${UPLOAD}?file_name=a.pdf`, send)).status).toBe(403);
    expect((await createTestApp().request(`${UPLOAD}?file_name=a.pdf`, send)).status).toBe(401);
  });

  describe('a link (D132)', () => {
    const file = {
      storageKey: newStorageKey(),
      originalName: 'laporan "akhir" é.pdf',
      contentType: 'application/pdf',
    };
    beforeAll(async () => {
      const source = join(HERMETIC_ENV.FILES_DISK_PATH, 'source');
      await Bun.write(source, samplePdf());
      await fileStorage.save(file.storageKey, source, file.contentType);
    });
    /** Followed as a browser does: without a token. */
    const follow = (url: string) => createTestApp().request(url);

    it('opens the file without a token, for a page of any origin, and is never run', async () => {
      const res = await follow((await fileStorage.link(file, 'inline')).url);
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer()).equals(samplePdf())).toBe(true);
      expect(Object.fromEntries(res.headers)).toMatchObject({
        'content-type': 'application/pdf',
        'content-disposition': `inline; filename="laporan _akhir_ _.pdf"; filename*=UTF-8''laporan%20%22akhir%22%20%C3%A9.pdf`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
        'cross-origin-resource-policy': 'cross-origin',
      });
      // What everything else answers is unchanged.
      const other = await follow('/');
      expect(other.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    });

    it('changed, over, or of another file: one and the same 403', async () => {
      const { url } = await fileStorage.link(file, 'attachment');
      const other = await fileStorage.link({ ...file, storageKey: newStorageKey() }, 'attachment');
      const over = await fileStorage.link(file, 'attachment', {
        now: Temporal.Now.instant().subtract({ hours: 1 }),
      });
      const signature = (link: string): string => link.split('.').at(-1) ?? '';
      const answers = await Promise.all(
        [
          over.url,
          `${url.slice(0, -1)}${url.endsWith('A') ? 'B' : 'A'}`,
          url.replace(signature(url), signature(other.url)),
          url.replace(/token=.*/, 'token=x'),
          url.replace(/token=.*/, 'token='),
        ].map(async (link) => {
          const res = await follow(link);
          const { message, error } = (await res.json()) as { message: string; error: object };
          return JSON.stringify([res.status, message, error]);
        }),
      );
      expect(new Set(answers).size).toBe(1);
      expect(answers[0]).toContain('403');
      expect(answers[0]).toContain('ERR_FILE_LINK_INVALID');
    });

    it('a file that is gone from the storage is a 503', async () => {
      const gone = await fileStorage.link({ ...file, storageKey: newStorageKey() }, 'inline');
      expect((await follow(gone.url)).status).toBe(503);
    });
  });

  it('the guide for frontends names every error a client can meet', () => {
    const guide = readFileSync(join(import.meta.dir, '../docs/files-guide.md'), 'utf-8');
    for (const code of Object.values(FILE_ERRORS)) expect(guide).toContain(`\`${code}\``);
  });

  it('is documented with its file types and its own limit', async () => {
    const res = await app.request(`${appConfig.API_BASE_PATH}/docs/openapi.json`);
    const { paths } = (await res.json()) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const operation = paths[UPLOAD]['post'];
    expect(operation['requestBody']).toMatchObject({
      required: true,
      content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
    });
    expect(Object.keys(operation['responses'] as object)).toContain('413');
  });
});
