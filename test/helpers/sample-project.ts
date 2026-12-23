/**
 * A project that adds what is its own without editing `src/core` (D97, D101). Definitions register
 * themselves when their file is imported and test files share one process, so this file is run in a
 * process of its own by `test/extension-points.test.ts` — importing it from a test would add its
 * codes to the API contract every other test reads. It prints one JSON report.
 */
import { parcelConfig } from './sample-config';
import { Hono } from 'hono';
import { z } from 'zod';
import { renderContractMarkdown } from '../../scripts/lib/api-contract/markdown';
import { ConflictError, defineErrorCodes, NotFoundError } from '../../src/core/errors';
import {
  asyncHandler,
  globalErrorHandler,
  requestContextMiddleware,
} from '../../src/core/middlewares';
import { buildOpenApiDocument, describeEndpoint } from '../../src/core/openapi';

const PARCEL_ERRORS = defineErrorCodes({
  PARCEL_SEALED: {
    type: 'CONFLICT',
    meaning: { id: 'Paket sudah disegel', en: 'The parcel is sealed' },
  },
});
const MESSAGES = {
  OPENED: { id: 'Paket dibuka', en: 'Parcel opened' },
  SEALED: { id: 'Paket sudah disegel', en: 'The parcel is sealed' },
} as const;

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
app.onError(globalErrorHandler);

const answer = async (path: string): Promise<{ status: number; code: string }> => {
  const res = await app.request(path);
  const body = (await res.json()) as { error: { code: string } };
  return { status: res.status, code: body.error.code };
};

const info = { title: 'Sample', version: '1.0.0', description: '' };
/** The parts of the document the report reads. */
interface SampleDocument {
  paths: Record<string, { get: { responses: Record<string, Record<string, unknown>> } }>;
  components: {
    schemas: {
      ErrorEnvelope: { properties: { error: { properties: { code: { enum: string[] } } } } };
    };
  };
}
const built = await buildOpenApiDocument(app, info);
const document = built as unknown as SampleDocument;
const owners = new Map(Object.keys(document.paths).map((path) => [`GET ${path}`, 'parcels']));
const markdown = renderContractMarkdown({ ...built }, owners);

const report = {
  parcelLimit: parcelConfig.PARCEL_LIMIT,
  documented: await answer('/parcels'),
  undocumented: await answer('/undocumented'),
  wrongClass: await answer('/wrong-class'),
  routeCodes: document.paths['/parcels'].get.responses['409']['x-error-codes'],
  envelopeCodes:
    document.components.schemas.ErrorEnvelope.properties.error.properties.code.enum.slice(-2),
  readme: markdown.get('README.md')?.includes('| `ERR_PARCEL_SEALED` | 409 | `CONFLICT` |'),
  moduleDocument: markdown.get('parcels.md')?.includes('ERR_PARCEL_SEALED` | Paket sudah disegel'),
};
export type SampleReport = typeof report;
console.log(JSON.stringify(report));
