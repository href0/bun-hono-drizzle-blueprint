/**
 * A project that adds what is its own without editing `src/core` (D97, D101). Definitions register
 * themselves when their file is imported and test files share one process, so this file is run in a
 * process of its own by `test/extension-points.test.ts` — importing it from a test would add its
 * codes to the API contract every other test reads. It prints one JSON report.
 */
import { parcelConfig } from './sample-config';
import { index } from 'drizzle-orm/pg-core';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { renderContractMarkdown } from '../../scripts/lib/api-contract/markdown';
import { defineCachePrefix } from '../../src/core/cache';
import { getActor, setActor } from '../../src/core/context/request-context';
import {
  ConflictError,
  defineErrorCodes,
  NotFoundError,
  UnauthorizedError,
} from '../../src/core/errors';
import {
  asyncHandler,
  authenticate,
  globalErrorHandler,
  requestContextMiddleware,
} from '../../src/core/middlewares';
import { buildOpenApiDocument, describeEndpoint } from '../../src/core/openapi';
import type { InboundChannel } from '../../src/core/security/inbound-channel';
import { isPublicRoute, type PublicRoute } from '../../src/core/security/public-routes';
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

const app = new Hono();
app.use('*', requestContextMiddleware());
app.get('/parcels', described('listed'), sealed);
app.get('/undocumented', described('missing'), sealed);
app.get(
  '/wrong-class',
  asyncHandler(() =>
    Promise.reject(new NotFoundError(MESSAGES.SEALED, { code: PARCEL_ERRORS.PARCEL_SEALED })),
  ),
);
app.use('/v1/scanners/*', scannerChannel.guard('/v1/scanners'));
app.use('/v1/*', authenticate({ basePath: '/v1', publicRoutes, channels: [scannerChannel] }));
const whoAmI = (c: Context): Response => c.json({ actor: getActor() });
app.get('/v1/tracking/:code', described('missing'), whoAmI);
app.delete('/v1/tracking/:code', described('missing'), whoAmI);
app.get('/v1/scanners/me', described('missing'), whoAmI);
app.get('/v1/parcels', described('missing'), whoAmI);
app.onError(globalErrorHandler);

const answer = async (
  path: string,
  headers: Record<string, string> = {},
  method = 'GET',
): Promise<{ status: number; code?: string; actor?: string }> => {
  const res = await app.request(path, { headers, method });
  const body = (await res.json()) as { error?: { code: string }; actor?: string };
  return { status: res.status, code: body.error?.code, actor: body.actor };
};
const SCANNER = { 'x-scanner-id': 's1' };

const info = { title: 'Sample', version: '1.0.0', description: '' };
/** The parts of the document the report reads. */
interface SampleDocument {
  paths: Record<
    string,
    Record<
      'get' | 'delete',
      { security?: unknown; responses: Record<string, Record<string, unknown>> }
    >
  >;
  components: {
    schemas: {
      ErrorEnvelope: { properties: { error: { properties: { code: { enum: string[] } } } } };
    };
  };
}
const built = await buildOpenApiDocument(app, info, {
  requiresAuthentication: (method, path) =>
    path.startsWith('/v1/') &&
    !isPublicRoute(publicRoutes, method, path.slice(3).replace(/\{(\w+)\}/g, ':$1')),
  inbound: { basePath: '/v1', channels: [scannerChannel] },
});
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
  documented: await answer('/parcels'),
  undocumented: await answer('/undocumented'),
  wrongClass: await answer('/wrong-class'),
  routeCodes: document.paths['/parcels'].get.responses['409']['x-error-codes'],
  envelopeCodes:
    document.components.schemas.ErrorEnvelope.properties.error.properties.code.enum.slice(-3),
  readme: markdown.get('README.md')?.includes('| `ERR_PARCEL_SEALED` | 409 | `CONFLICT` |'),
  channel: {
    verified: await answer('/v1/scanners/me', SCANNER),
    refused: await answer('/v1/scanners/me'),
    elsewhere: await answer('/v1/parcels', SCANNER),
    security: document.paths['/v1/scanners/me'].get.security,
    codes: document.paths['/v1/scanners/me'].get.responses['401']['x-error-codes'],
  },
  publicRoute: {
    open: await answer('/v1/tracking/p1'),
    otherMethod: await answer('/v1/tracking/p1', {}, 'DELETE'),
    security: document.paths['/v1/tracking/{code}'].get.security ?? null,
    otherSecurity: document.paths['/v1/tracking/{code}'].delete.security,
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
