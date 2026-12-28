/**
 * Uploading a file through createApp(): the pipeline, the guard, the limits and the check of the
 * content are real, the storage is the folder of the hermetic tests; only the row is a stub.
 * With a real server and PostgreSQL: test/integration/files.int.ts.
 */
import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { rmSync } from 'node:fs';
import type { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import { appConfig, httpConfig, uploadConfig } from '../src/config';
import { fileStorage } from '../src/core/files';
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

  beforeAll(async () => {
    create = spyOn(filesRepository, 'create').mockImplementation(
      async (input) =>
        ({
          ...input,
          id: '0192f1d0-7c2e-7a51-9b3e-4f5a6b7c8d9e',
          attachedAt: null,
          ownerId: '0192f1d0-0000-7000-8000-00000000a11c',
          createdAt: AT,
          updatedAt: AT,
          createdBy: 'system',
          updatedBy: 'system',
          deletedAt: null,
        }) satisfies StoredFile,
    );
    app = await authorize(createTestApp(), ['files.create']);
  });
  afterAll(() => {
    create.mockRestore();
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

    gate.resolve(undefined);
    await Promise.all(busy);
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
