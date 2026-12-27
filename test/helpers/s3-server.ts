interface Failure {
  status: number;
  code: string;
  method?: string;
}

/** What `Bun.S3Client` gets from an S3 server, as far as the unit tests of `S3Storage` need it. */
export interface FakeS3 {
  endpoint: string;
  /** Stored objects by path, `/<bucket>/<key>`. */
  objects: Map<string, { content: ArrayBuffer; type: string | null }>;
  /** Every request, `<method> <path>`. */
  requests: string[];
  /** From now on answers this instead (to `method` only, when given), or nothing (`'silence'`). */
  failWith: (failure: Failure | 'silence' | undefined) => void;
  stop: () => Promise<void>;
}

const xml = (status: number, body: string): Response =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, {
    status,
    headers: { 'Content-Type': 'application/xml' },
  });

const refusal = (status: number, code: string): Response =>
  xml(status, `<Error><Code>${code}</Code><Message>${code} at the server</Message></Error>`);

/**
 * An S3 server in memory. It checks no signature and knows no multipart upload: both are proven
 * against a real server (`test/integration/files.int.ts`).
 */
export const startFakeS3 = (): FakeS3 => {
  const objects: FakeS3['objects'] = new Map();
  const requests: string[] = [];
  let failure: Failure | 'silence' | undefined;

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      requests.push(`${request.method} ${pathname}`);
      if (failure === 'silence') return new Promise<Response>(() => undefined);
      if (failure !== undefined && (failure.method ?? request.method) === request.method) {
        return refusal(failure.status, failure.code);
      }

      const found = objects.get(pathname);
      switch (request.method) {
        case 'PUT':
          objects.set(pathname, {
            content: await request.arrayBuffer(),
            type: request.headers.get('content-type'),
          });
          return new Response(null, { headers: { ETag: '"etag"' } });
        case 'DELETE':
          objects.delete(pathname);
          return new Response(null, { status: 204 });
        default:
          if (pathname.split('/').length === 2 || pathname.endsWith('/')) {
            return xml(200, '<ListBucketResult><KeyCount>0</KeyCount></ListBucketResult>');
          }
          if (found === undefined) return refusal(404, 'NoSuchKey');
          return new Response(found.content, {
            headers: { ETag: '"etag"', 'Last-Modified': 'Sun, 27 Dec 2026 00:00:00 GMT' },
          });
      }
    },
  });

  return {
    endpoint: server.url.origin,
    objects,
    requests,
    failWith: (next) => {
      failure = next;
    },
    stop: () => server.stop(true),
  };
};
