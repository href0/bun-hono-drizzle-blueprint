import { describe, expect, it } from 'bun:test';
import { createApp, INBOUND_CHANNELS, PUBLIC_ROUTES, WEBHOOK_VENDORS } from '../src/app';
import { appConfig, buildAppConfig } from '../src/config';
import { errorRegistry } from '../src/core/errors';
import { inboundChannelOf } from '../src/core/security/inbound-channel';
import { isPublicRoute } from '../src/core/security/public-routes';
import { isSnakeCaseKey } from '../src/utils/case-converter.util';

interface Operation {
  summary?: string;
  security?: Record<string, string[]>[];
  parameters?: { in: string; name: string }[];
  requestBody?: unknown;
  responses: Record<string, unknown>;
}
interface Document {
  paths: Record<string, Record<string, Operation>>;
  components: Record<string, Record<string, unknown> | undefined>;
}

const app = createApp();
const docsPath = `${appConfig.API_BASE_PATH}/docs`;

const loadDocument = async (): Promise<Document> => {
  const res = await app.request(`${docsPath}/openapi.json`);
  expect(res.status).toBe(200);
  return (await res.json()) as Document;
};

/** Every property name of every schema in the document, with where it was found. */
const propertyNames = (node: unknown, at = '$'): { name: string; at: string }[] => {
  if (Array.isArray(node))
    return node.flatMap((item, i) => propertyNames(item, `${at}[${String(i)}]`));
  if (typeof node !== 'object' || node === null) return [];
  return Object.entries(node).flatMap(([key, value]) => {
    const own =
      key === 'properties' && typeof value === 'object' && value !== null
        ? Object.keys(value).map((name) => ({ name, at }))
        : [];
    return [...own, ...propertyNames(value, `${at}.${key}`)];
  });
};

/** Every array inside a schema (`$ref`s followed once each), with where it was found. */
const arraysIn = (
  doc: Document,
  node: unknown,
  at: string,
  seen: readonly string[] = [],
): { at: string; bounded: boolean }[] => {
  if (Array.isArray(node)) return node.flatMap((item) => arraysIn(doc, item, at, seen));
  if (typeof node !== 'object' || node === null) return [];
  const schema = new Map(Object.entries(node));
  const ref: unknown = schema.get('$ref');
  if (typeof ref === 'string') {
    if (seen.includes(ref)) return [];
    const schemas = new Map(Object.entries(doc.components.schemas ?? {}));
    return arraysIn(doc, schemas.get(ref.split('/').at(-1) ?? ''), at, [...seen, ref]);
  }
  const own = [schema.get('type')].flat().includes('array')
    ? [{ at, bounded: typeof schema.get('maxItems') === 'number' }]
    : [];
  const properties = Object.entries((schema.get('properties') ?? {}) as object);
  return [
    ...own,
    ...properties.flatMap(([name, value]) => arraysIn(doc, value, `${at}.${name}`, seen)),
    ...arraysIn(doc, schema.get('items'), `${at}[]`, seen),
    ...arraysIn(doc, schema.get('additionalProperties'), `${at}{*}`, seen),
    ...['anyOf', 'oneOf', 'allOf'].flatMap((key) => arraysIn(doc, schema.get(key), at, seen)),
  ];
};

describe('OpenAPI document (createApp)', () => {
  it('documents every route of the app except the docs routes themselves', async () => {
    const doc = await loadDocument();
    const routes = new Set(
      app.routes
        .filter((route) => route.method !== 'ALL' && !route.path.startsWith(docsPath))
        .map((route) => `${route.method} ${route.path.replace(/:(\w+)/g, '{$1}')}`),
    );
    const documented = new Set(
      Object.entries(doc.paths).flatMap(([path, item]) =>
        Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`),
      ),
    );

    // A new route without any OpenAPI metadata fails here.
    expect([...routes].filter((route) => !documented.has(route))).toEqual([]);
    expect(routes.size).toBeGreaterThanOrEqual(7);
  });

  it('has describeEndpoint() on every operation (summary + success response)', async () => {
    // validate() alone also puts a route in the document (request side only), so presence is not
    // enough: summary and a 2xx response come only from describeEndpoint().
    const doc = await loadDocument();
    const incomplete = Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(
          ([, op]) =>
            !op.summary || !Object.keys(op.responses).some((status) => status.startsWith('2')),
        )
        .map(([method]) => `${method.toUpperCase()} ${path}`),
    );
    expect(incomplete).toEqual([]);
  });

  it('contains only JSON Schema: every $ref resolves, no raw Zod object leaked in', async () => {
    const doc = await loadDocument();
    const text = JSON.stringify(doc);
    const unresolved = [...new Set(text.match(/"\$ref":"[^"]*"/g) ?? [])]
      .map((match) => match.slice('"$ref":"'.length, -1))
      .filter((ref) => {
        const [kind, name] = ref.replace('#/components/', '').split('/');
        const group = new Map(Object.entries(doc.components)).get(kind);
        return !ref.startsWith('#/components/') || !(name && group && name in group);
      });
    expect(unresolved).toEqual([]);
    // A Zod schema serialized as is (a resolver added after generation) shows up as `"vendor":"zod"`.
    expect(text).not.toContain('"vendor":"zod"');
  });

  it('documents the messages of every success and the codes of every error (generated contract)', async () => {
    const doc = await loadDocument();
    const problems = Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.entries(item).flatMap(([method, op]) =>
        Object.entries(op.responses).flatMap(([status, response]) => {
          const where = `${method.toUpperCase()} ${path} ${status}`;
          const fields = new Map(Object.entries(response as Record<string, unknown>));
          if (Number(status) < 400) {
            // A file (`DownloadResponse`) has no envelope to put a message in.
            const types = Object.keys(fields.get('content') ?? {});
            if (types.length > 0 && !types.includes('application/json')) return [];
            const messages = fields.get('x-success-messages');
            const valid =
              Array.isArray(messages) &&
              messages.length > 0 &&
              messages.every(
                (m: { id?: unknown; en?: unknown }) =>
                  typeof m.id === 'string' && typeof m.en === 'string',
              );
            return valid ? [] : [`${where}: no x-success-messages`];
          }
          const codes = fields.get('x-error-codes');
          if (!Array.isArray(codes) || codes.length === 0) return [`${where}: no x-error-codes`];
          return (codes as string[])
            .filter((code) => errorRegistry.entryOf(code)?.status !== Number(status))
            .map((code) => `${where}: ${code} is not a ${status} code (its definition)`);
        }),
      ),
    );
    expect(problems).toEqual([]);
  });

  it('uses snake_case for every schema property and query parameter', async () => {
    const doc = await loadDocument();
    const offending = propertyNames(doc).filter(({ name }) => !isSnakeCaseKey(name));
    const queryNames = Object.values(doc.paths)
      .flatMap((item) => Object.values(item))
      .flatMap((operation) => operation.parameters ?? [])
      .filter((parameter) => parameter.in === 'query' && !isSnakeCaseKey(parameter.name));

    expect(offending).toEqual([]);
    expect(queryNames).toEqual([]);
  });

  it('documents 400 wherever the route validates a body or query/path parameters', async () => {
    const doc = await loadDocument();
    const validates = (op: Operation): boolean =>
      op.requestBody !== undefined ||
      (op.parameters ?? []).some(
        (parameter) => parameter.in === 'query' || parameter.in === 'path',
      );
    const missing = Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([, op]) => validates(op) && !op.responses['400'])
        .map(([method]) => `${method.toUpperCase()} ${path}`),
    );
    expect(missing).toEqual([]);
  });

  it('bounds every array a client can send (R95)', async () => {
    const doc = await loadDocument();
    const arrays = Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.entries(item).flatMap(([method, op]) => {
        const { content = {} } = (op.requestBody ?? {}) as {
          content?: Record<string, { schema?: unknown }>;
        };
        return Object.values(content).flatMap((media) =>
          arraysIn(doc, media.schema, `${method.toUpperCase()} ${path} body`),
        );
      }),
    );
    // Guards the search itself: the RBAC lists are in every project.
    expect(arrays.length).toBeGreaterThan(0);
    expect(arrays.filter(({ bounded }) => !bounded).map(({ at }) => at)).toEqual([]);
  });

  it('documents the common headers on every operation and response', async () => {
    const doc = await loadDocument();
    const operations = Object.values(doc.paths).flatMap((item) => Object.values(item));
    for (const op of operations) {
      expect(JSON.stringify(op.parameters)).toContain('#/components/parameters/AcceptLanguage');
      expect(JSON.stringify(op.parameters)).toContain('#/components/parameters/RequestId');
      for (const response of Object.values(op.responses) as {
        headers?: Record<string, unknown>;
      }[]) {
        expect(Object.keys(response.headers ?? {})).toEqual(
          expect.arrayContaining(['X-Request-ID', 'Content-Language']),
        );
      }
    }
  });

  it('marks exactly the operations authenticate() protects with bearerAuth and their 401', async () => {
    const v1 = `${appConfig.API_BASE_PATH}/v1`;
    const wrong = Object.entries((await loadDocument()).paths).flatMap(([path, item]) =>
      Object.entries(item).flatMap(([method, operation]) => {
        const routePath = path.slice(v1.length).replace(/\{(\w+)\}/g, ':$1');
        if (path.startsWith(`${v1}/`) && inboundChannelOf(INBOUND_CHANNELS, routePath)) return [];
        if (path.startsWith(`${appConfig.API_BASE_PATH}/webhooks/`)) return [];
        const protectedRoute =
          path.startsWith(`${v1}/`) &&
          !isPublicRoute(PUBLIC_ROUTES, method.toUpperCase(), routePath);
        const documented =
          JSON.stringify(operation.security) === JSON.stringify([{ bearerAuth: [] }]) &&
          '401' in operation.responses;
        const unmarked = operation.security === undefined;
        return (protectedRoute ? documented : unmarked) ? [] : [`${method} ${path}`];
      }),
    );

    expect(wrong).toEqual([]);
  });

  it('marks webhook routes with the signature header scheme of their vendor and 401 (not bearerAuth)', async () => {
    const document = await loadDocument();
    const schemes = (document.components as { securitySchemes?: Record<string, { name?: string }> })
      .securitySchemes;
    const prefix = `${appConfig.API_BASE_PATH}/webhooks/`;
    const operations = Object.entries(document.paths)
      .filter(([path]) => path.startsWith(prefix))
      .flatMap(([path, item]) => Object.values(item).map((op) => ({ path, op })));
    // No vendor (a fresh project after `bun run setup`) = no webhook operations.
    expect(operations.length > 0).toBe(WEBHOOK_VENDORS.length > 0);

    for (const { path, op } of operations) {
      const vendor = WEBHOOK_VENDORS.find((entry) => path.startsWith(`${prefix}${entry.vendor}`));
      expect(vendor).toBeDefined();
      const scheme = `${vendor?.vendor ?? ''}-webhook`;
      expect(op.security).toEqual([{ [scheme]: [] }]);
      expect(new Map(Object.entries(schemes ?? {})).get(scheme)?.name).toBe(
        vendor?.signatureHeader,
      );
      expect(Object.keys(op.responses)).toContain('401');
    }
  });

  // partner:start
  it('marks partner routes with the four signing headers (not bearerAuth), 401 and 403', async () => {
    const document = await loadDocument();
    const v1 = `${appConfig.API_BASE_PATH}/v1`;
    const schemes = (document.components as { securitySchemes?: Record<string, { name?: string }> })
      .securitySchemes;
    const partnerSchemes = Object.entries(schemes ?? {})
      .filter(([, scheme]) => scheme.name?.startsWith('x-partner-'))
      .map(([name]) => name);
    expect(
      partnerSchemes.map((name) => new Map(Object.entries(schemes ?? {})).get(name)?.name).sort(),
    ).toEqual(['x-partner-key', 'x-partner-nonce', 'x-partner-signature', 'x-partner-timestamp']);

    const partnerOperations = Object.entries(document.paths)
      .filter(([path]) => path.startsWith(`${v1}/partner/`))
      .flatMap(([path, item]) =>
        Object.entries(item).map(([method, op]) => ({ path, method, op })),
      );
    expect(partnerOperations.length).toBeGreaterThan(0);
    for (const { op } of partnerOperations) {
      expect(op.security).toEqual([Object.fromEntries(partnerSchemes.map((name) => [name, []]))]);
      expect(Object.keys(op.responses)).toEqual(expect.arrayContaining(['401', '403']));
    }
  });
  // partner:end

  it('serves the reference UI', async () => {
    const res = await app.request(docsPath);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
  });
});

describe('API_DOCS_ENABLED', () => {
  it('defaults to on, except in production; an explicit value wins', () => {
    expect(buildAppConfig({ NODE_ENV: 'development' }).API_DOCS_ENABLED).toBe(true);
    expect(buildAppConfig({ NODE_ENV: 'test' }).API_DOCS_ENABLED).toBe(true);
    expect(buildAppConfig({ NODE_ENV: 'production' }).API_DOCS_ENABLED).toBe(false);
    expect(
      buildAppConfig({ NODE_ENV: 'production', API_DOCS_ENABLED: 'true' }).API_DOCS_ENABLED,
    ).toBe(true);
    expect(buildAppConfig({ API_DOCS_ENABLED: 'false' }).API_DOCS_ENABLED).toBe(false);
    expect(() => buildAppConfig({ API_DOCS_ENABLED: 'yes' })).toThrow('API_DOCS_ENABLED');
  });
});
