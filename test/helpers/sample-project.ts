/**
 * A project that adds what is its own without editing `src/core` (D97, D101, D106). Definitions register
 * themselves when their file is imported and test files share one process, so this file is run in a
 * process of its own by `test/extension-points.test.ts` — importing it from a test would add its
 * codes to the API contract every other test reads. It prints one JSON report.
 */
import { parcelConfig } from './sample-config';
import { index } from 'drizzle-orm/pg-core';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { renderContractMarkdown } from '../../scripts/lib/api-contract/markdown';
import { buildApp } from '../../src/core/app';
import { cacheService, defineCachePrefix } from '../../src/core/cache';
import { getActor, setActor } from '../../src/core/context/request-context';
import {
  APP_ERROR_CODES,
  ConflictError,
  defineErrorCodes,
  NotFoundError,
  UnauthorizedError,
} from '../../src/core/errors';
import { asyncHandler, type WebhookVendor } from '../../src/core/middlewares';
import { describeEndpoint, type OpenApiDocument } from '../../src/core/openapi';
import type { InboundChannel } from '../../src/core/security/inbound-channel';
import type { PublicRoute } from '../../src/core/security/public-routes';
import * as platformSchema from '../../src/database/schema';
import { APPEND_ONLY_TABLES } from '../../src/database/schema/append-only-tables';
import {
  parentReference,
  sequentialPrimaryKey,
  timestamps,
  uuidPrimaryKey,
} from '../../src/database/schema/columns';
import { PERMANENT_UNIQUE_INDEXES } from '../../src/database/schema/permanent-unique-indexes';
import { schemaViolations } from './table-conventions';

const PARCEL_ERRORS = defineErrorCodes({
  PARCEL_SEALED: {
    type: 'CONFLICT',
    meaning: { id: 'Paket sudah disegel', en: 'The parcel is sealed' },
  },
  SCANNER_UNKNOWN: {
    type: 'UNAUTHORIZED',
    meaning: { id: 'Pemindai tidak dikenal', en: 'Unknown scanner' },
  },
});
const MESSAGES = {
  OPENED: { id: 'Paket dibuka', en: 'Parcel opened' },
  SEALED: { id: 'Paket sudah disegel', en: 'The parcel is sealed' },
  UNKNOWN: { id: 'Pemindai tidak dikenal', en: 'Unknown scanner' },
} as const;

/** An inbound channel of the project: its own callers, prefix, guard, actor and error code. */
const scannerChannel: InboundChannel = {
  prefix: '/scanners',
  guard: () => async (c, next) => {
    const scanner = c.req.header('x-scanner-id');
    if (scanner !== 's1') {
      throw new UnauthorizedError(MESSAGES.UNKNOWN, { code: PARCEL_ERRORS.SCANNER_UNKNOWN });
    }
    setActor(`scanner:${scanner}`);
    await next();
  },
  isVerified: () => getActor().startsWith('scanner:'),
  securitySchemes: { scannerId: { type: 'apiKey', in: 'header', name: 'x-scanner-id' } },
  errors: [{ status: 401, codes: [PARCEL_ERRORS.SCANNER_UNKNOWN] }],
};

/** A vendor of the project, with its verifier (D23). */
const courier: WebhookVendor = {
  vendor: 'courier',
  signatureHeader: 'x-courier-signature',
  verify: ({ header }) => header('x-courier-signature') === 'signed',
};

/** A route of the project that needs no access token (D105). */
const publicRoutes: readonly PublicRoute[] = [{ method: 'GET', path: '/tracking/:code' }];

const described = (codes: 'listed' | 'missing'): ReturnType<typeof describeEndpoint> =>
  describeEndpoint({
    tags: ['Parcels'],
    summary: 'Open a parcel',
    response: { status: 200, description: 'Opened', message: MESSAGES.OPENED, data: z.null() },
    errors: codes === 'listed' ? [{ status: 409, codes: [PARCEL_ERRORS.PARCEL_SEALED] }] : [],
  });
const sealed = asyncHandler(() =>
  Promise.reject(new ConflictError(MESSAGES.SEALED, { code: PARCEL_ERRORS.PARCEL_SEALED })),
);

const whoAmI = (c: Context): Response => c.json({ actor: getActor() });

// Behind the project's own channel: its verified callers meet the codes the project defines.
const v1Routes = new Hono();
v1Routes.get('/scanners/me', described('missing'), whoAmI);
v1Routes.get('/scanners/sealed', described('listed'), sealed);
v1Routes.get('/scanners/undocumented', described('missing'), sealed);
v1Routes.get(
  '/scanners/wrong-class',
  asyncHandler(() =>
    Promise.reject(new NotFoundError(MESSAGES.SEALED, { code: PARCEL_ERRORS.PARCEL_SEALED })),
  ),
);
v1Routes.get('/tracking/:code', described('missing'), whoAmI);
v1Routes.delete('/tracking/:code', described('missing'), whoAmI);
v1Routes.get('/parcels', described('missing'), whoAmI);
const webhookRoutes = new Hono();
webhookRoutes.post('/courier/events', described('missing'), whoAmI);
webhookRoutes.post('/unlisted/events', described('missing'), whoAmI);

/** The pipeline of the platform itself, with nothing but the parts of this project (D106). */
const app = buildApp({
  info: { title: 'Sample', version: '1.0.0', description: '' },
  healthRoutes: new Hono(),
  webhookVendors: [courier],
  webhookRoutes,
  channels: [scannerChannel],
  publicRoutes,
  v1Routes,
  permissionLookup: () => Promise.resolve({ superAdmin: false, permissions: [] }),
});

/** Which rate limit counted each request: in memory, there is no Redis here. */
const counted: string[] = [];
cacheService.get = () => Promise.resolve(null);
cacheService.increment = (key) => {
  counted.push(key.split(':').at(1) ?? key);
  return Promise.resolve({ count: 1, ttlSeconds: 60 });
};

const answer = async (
  path: string,
  headers: Record<string, string> = {},
  method = 'GET',
): Promise<{ status: number; code?: string; actor?: string; limits: string[] }> => {
  counted.length = 0;
  const res = await app.request(`/api${path}`, { headers, method });
  const body = (await res.json()) as { error?: { code: string }; actor?: string };
  return { status: res.status, code: body.error?.code, actor: body.actor, limits: [...counted] };
};
const SCANNER = { 'x-scanner-id': 's1' };

/** The parts of the document the report reads. */
interface SampleDocument {
  paths: Record<
    string,
    Record<
      'get' | 'post' | 'delete',
      { security?: unknown; responses: Record<string, Record<string, unknown>> }
    >
  >;
  components: {
    schemas: {
      ErrorEnvelope: { properties: { error: { properties: { code: { enum: string[] } } } } };
    };
  };
}
const built = (await (await app.request('/api/docs/openapi.json')).json()) as OpenApiDocument;
const document = built as unknown as SampleDocument;
const owners = new Map(
  Object.entries(document.paths).flatMap(([path, operations]) =>
    Object.keys(operations).map(
      (method) => [`${method.toUpperCase()} ${path}`, 'parcels'] as const,
    ),
  ),
);
const markdown = renderContractMarkdown({ ...built }, owners);

/** Tables of the project: one that refers to a table of the platform, and a record table. */
const { appTable, users } = platformSchema;
const parcels = appTable(
  'parcels',
  { id: uuidPrimaryKey(), ownerId: parentReference('owner_id', () => users.id), ...timestamps() },
  (t) => [index('parcels_owner_id_idx').on(t.ownerId)],
);
const parcelScans = appTable('parcel_scans', { id: sequentialPrimaryKey(), ...timestamps() });
const unindexedParcels = appTable('unindexed_parcels', {
  id: uuidPrimaryKey(),
  ownerId: parentReference('owner_id', () => users.id),
});
const projectSchema = { ...platformSchema, parcels, parcelScans };
const exceptions = {
  appendOnlyTables: { ...APPEND_ONLY_TABLES, parcel_scans: 'one row per scan, never changed' },
  permanentUniqueIndexes: PERMANENT_UNIQUE_INDEXES,
};

const report = {
  parcelLimit: parcelConfig.PARCEL_LIMIT,
  documented: await answer('/v1/scanners/sealed', SCANNER),
  undocumented: await answer('/v1/scanners/undocumented', SCANNER),
  wrongClass: await answer('/v1/scanners/wrong-class', SCANNER),
  routeCodes: document.paths['/api/v1/scanners/sealed'].get.responses['409']['x-error-codes'],
  // What follows the platform's list, however many codes a project added to that list itself.
  definedCodes:
    document.components.schemas.ErrorEnvelope.properties.error.properties.code.enum.slice(
      Object.keys(APP_ERROR_CODES).length,
    ),
  readme: markdown.get('README.md')?.includes('| `ERR_PARCEL_SEALED` | 409 | `CONFLICT` |'),
  channel: {
    verified: await answer('/v1/scanners/me', SCANNER),
    refused: await answer('/v1/scanners/me'),
    elsewhere: await answer('/v1/parcels', SCANNER),
    security: document.paths['/api/v1/scanners/me'].get.security,
    codes: document.paths['/api/v1/scanners/me'].get.responses['401']['x-error-codes'],
  },
  publicRoute: {
    open: await answer('/v1/tracking/p1'),
    otherMethod: await answer('/v1/tracking/p1', {}, 'DELETE'),
    security: document.paths['/api/v1/tracking/{code}'].get.security ?? null,
    otherSecurity: document.paths['/api/v1/tracking/{code}'].delete.security,
  },
  webhook: {
    verified: await answer('/webhooks/courier/events', { 'x-courier-signature': 'signed' }, 'POST'),
    refused: await answer('/webhooks/courier/events', {}, 'POST'),
    unlisted: await answer(
      '/webhooks/unlisted/events',
      { 'x-courier-signature': 'signed' },
      'POST',
    ),
    security: document.paths['/api/webhooks/courier/events'].post.security,
  },
  tables: {
    valid: schemaViolations(projectSchema, exceptions),
    broken: schemaViolations({ ...projectSchema, unindexedParcels }, exceptions),
    unlisted: schemaViolations(projectSchema, {
      ...exceptions,
      appendOnlyTables: APPEND_ONLY_TABLES,
    }),
  },
  cachePrefix: defineCachePrefix('parcel'),
  moduleDocument: markdown.get('parcels.md')?.includes('ERR_PARCEL_SEALED` | Paket sudah disegel'),
};
export type SampleReport = typeof report;
console.log(JSON.stringify(report));
