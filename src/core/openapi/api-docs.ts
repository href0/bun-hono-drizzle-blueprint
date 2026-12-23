import { Scalar } from '@scalar/hono-api-reference';
import type { Hono } from 'hono';
import { generateSpecs } from 'hono-openapi';
import { toSnakeCaseOpenApi } from '../../utils/openapi-case.util';
import { addCommonHeaders } from './common-headers';
import { APP_ERROR_CODES } from '../errors/error-codes';
import { errorRegistry } from '../errors/error-registry';
import { inboundChannelOf, type InboundChannel } from '../security/inbound-channel';
import {
  ERROR_CODE_LIST,
  ERROR_CODES_KEY,
  errorCodeEntries,
  errorResponseObject,
  type ErrorSpec,
} from './describe-endpoint';

/**
 * The Scalar UI bundle, pinned: unpinned it would load whatever version the CDN serves today.
 * Bump together with `@scalar/hono-api-reference`.
 */
export const SCALAR_BUNDLE_URL = 'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.72.4';

export interface ApiDocsInfo {
  title: string;
  version: string;
  description: string;
}

export type OpenApiDocument = Awaited<ReturnType<typeof generateSpecs>>;

/** Whether an operation needs an access token; `path` in OpenAPI form (`/api/v1/users/{id}`). */
export type RequiresAuthentication = (method: string, path: string) => boolean;

type SecuritySchemes = NonNullable<OpenApiDocument['components']['securitySchemes']>;

interface SecuredOperation {
  security?: unknown[];
  responses?: Record<string, unknown>;
  [ERROR_CODE_LIST]?: string[];
}

/** The part of the `ErrorEnvelope` component that lists the codes (`errorEnvelopeSchema`). */
interface ErrorEnvelopeJson {
  properties: { error: { properties: { code: { enum: readonly string[] } } } };
}

/** The codes each authentication mechanism answers with (documented on every operation it guards). */
const BEARER_ERRORS: readonly ErrorSpec[] = [
  {
    status: 401,
    codes: [
      APP_ERROR_CODES.UNAUTHORIZED,
      APP_ERROR_CODES.AUTH_TOKEN_EXPIRED,
      APP_ERROR_CODES.AUTH_TOKEN_INVALID,
    ],
  },
];
const WEBHOOK_ERRORS: readonly ErrorSpec[] = [
  { status: 401, codes: [APP_ERROR_CODES.WEBHOOK_SIGNATURE_INVALID] },
];

const addErrorCodes = (operation: SecuredOperation, specs: readonly ErrorSpec[]): void => {
  operation[ERROR_CODE_LIST] = [...(operation[ERROR_CODE_LIST] ?? []), ...errorCodeEntries(specs)];
};

/** The inbound channels of the versioned API (`<base>/v1`), each with its own guard. */
export interface ChannelDocs {
  basePath: string;
  channels: readonly InboundChannel[];
}

/** Vendor webhooks under one prefix (`<base>/webhooks`), each verified by its own signature header. */
export interface WebhookDocs {
  pathPrefix: string;
  vendors: readonly { vendor: string; signatureHeader: string }[];
}

/** How `createApp()` authenticates each operation; the document marks them the same way. */
export interface SecurityRules {
  requiresAuthentication?: RequiresAuthentication;
  /** Operations behind the guard of an inbound channel: documented with its headers and errors. */
  inbound?: ChannelDocs;
  /** Operations behind a vendor's `webhookAuth()`: documented with that vendor's signature header. */
  webhooks?: WebhookDocs;
}

const webhookSchemeName = (vendor: string): string => `${vendor}-webhook`;

/**
 * Every security scheme by name. A name used twice is refused: one would replace the other, and the
 * document would state the wrong header for a whole channel (or for every access token).
 */
const securitySchemesOf = ({ inbound, webhooks }: SecurityRules): SecuritySchemes => {
  const schemes = new Map<string, SecuritySchemes[string]>([
    ['bearerAuth', { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }],
  ]);
  const added: [string, SecuritySchemes[string]][] = [
    ...(inbound?.channels ?? []).flatMap((channel) => Object.entries(channel.securitySchemes)),
    ...(webhooks?.vendors ?? []).map(
      ({ vendor, signatureHeader }): [string, SecuritySchemes[string]] => [
        webhookSchemeName(vendor),
        {
          type: 'apiKey',
          in: 'header',
          name: signatureHeader,
          description: `Signature of the ${vendor} webhook, per the vendor's documentation`,
        },
      ],
    ),
  ];
  for (const [name, scheme] of added) {
    if (schemes.has(name)) throw new Error(`Security scheme "${name}" is defined twice`);
    schemes.set(name, scheme);
  }
  return Object.fromEntries(schemes);
};

/** The vendor of a webhook operation (`<prefix>/<vendor>/…`), if the path is one. */
const webhookVendorOf = (webhooks: WebhookDocs | undefined, path: string): string | undefined => {
  if (!webhooks || !path.startsWith(`${webhooks.pathPrefix}/`)) return undefined;
  const segment = path
    .slice(webhooks.pathPrefix.length + 1)
    .split('/')
    .at(0);
  return webhooks.vendors.find((entry) => entry.vendor === segment)?.vendor;
};

/** The inbound channel of an operation (`<base>/v1<prefix>/…`), if the path is one. */
const channelOf = (inbound: ChannelDocs | undefined, path: string): InboundChannel | undefined =>
  inbound && path.startsWith(`${inbound.basePath}/`)
    ? inboundChannelOf(inbound.channels, path.slice(inbound.basePath.length))
    : undefined;

/**
 * Marks every operation that `authenticate()` protects (`bearerAuth` + 401), every one of an
 * inbound channel (its headers + the statuses its guard sends) and every vendor webhook (the
 * vendor's signature header + 401).
 */
const addSecurity = (document: OpenApiDocument, rules: SecurityRules): OpenApiDocument => {
  const requiresAuthentication = rules.requiresAuthentication ?? ((): boolean => false);
  for (const [path, item] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(item as Record<string, SecuredOperation>)) {
      const webhookVendor = webhookVendorOf(rules.webhooks, path);
      const channel = channelOf(rules.inbound, path);
      if (webhookVendor !== undefined) {
        operation.security = [{ [webhookSchemeName(webhookVendor)]: [] }];
        operation.responses = { ...operation.responses, 401: errorResponseObject(401) };
        addErrorCodes(operation, WEBHOOK_ERRORS);
      } else if (channel !== undefined) {
        operation.security = [
          Object.fromEntries(Object.keys(channel.securitySchemes).map((name) => [name, []])),
        ];
        operation.responses = {
          ...operation.responses,
          ...Object.fromEntries(
            channel.errors.map((spec) => {
              const status = typeof spec === 'number' ? spec : spec.status;
              return [String(status), errorResponseObject(status)];
            }),
          ),
        };
        addErrorCodes(operation, channel.errors);
      } else if (requiresAuthentication(method.toUpperCase(), path)) {
        operation.security = [{ bearerAuth: [] }];
        operation.responses = { ...operation.responses, 401: errorResponseObject(401) };
        addErrorCodes(operation, BEARER_ERRORS);
      }
    }
  }
  return document;
};

/**
 * Turns each operation's `x-error-code-list` (appended by every middleware that documents an
 * error) into `x-error-codes` on the response of that status — sorted, without duplicates.
 */
const groupErrorCodes = (document: OpenApiDocument): OpenApiDocument => {
  for (const item of Object.values(document.paths)) {
    for (const operation of Object.values(item as Record<string, SecuredOperation>)) {
      const byStatus = new Map<string, Set<string>>();
      for (const entry of operation[ERROR_CODE_LIST] ?? []) {
        const [status = '', code = ''] = entry.split(' ');
        byStatus.set(status, new Set([...(byStatus.get(status) ?? []), code]));
      }
      Reflect.deleteProperty(operation, ERROR_CODE_LIST);
      for (const [status, codes] of byStatus) {
        const response = new Map(Object.entries(operation.responses ?? {})).get(status);
        if (typeof response === 'object' && response !== null) {
          Object.assign(response, { [ERROR_CODES_KEY]: [...codes].sort() });
        }
      }
    }
  }
  return document;
};

/**
 * Lists every defined code in the shared `ErrorEnvelope`. Done here and not in its schema: that is
 * built when core loads, before any module has defined its codes.
 */
const listErrorCodes = (document: OpenApiDocument): OpenApiDocument => {
  const envelope = document.components.schemas?.ErrorEnvelope as ErrorEnvelopeJson | undefined;
  if (envelope !== undefined) {
    envelope.properties.error.properties.code.enum = errorRegistry.codes();
  }
  return document;
};

/**
 * The OpenAPI 3.1 document of every route described with `describeEndpoint()` (request side from
 * `validate()`), with the platform's common headers, in the snake_case wire contract.
 */
export const buildOpenApiDocument = async (
  app: Hono,
  info: ApiDocsInfo,
  security: SecurityRules = {},
): Promise<OpenApiDocument> => {
  const document = await generateSpecs(app, {
    documentation: {
      info,
      components: { securitySchemes: securitySchemesOf(security) },
    },
  });
  return toSnakeCaseOpenApi(
    addCommonHeaders(listErrorCodes(groupErrorCodes(addSecurity(document, security)))),
  );
};

/**
 * Mounts `GET <basePath>/docs/openapi.json` and the Scalar reference UI at `GET <basePath>/docs`.
 * Mount it after every other route. Disabled (not mounted, so 404) when `enabled` is false —
 * `API_DOCS_ENABLED`, off by default in production. `document` shares a document the app already
 * builds (`src/app.ts`: also the source of the endpoints per permission); without it the document
 * is built here from `info` and `security`.
 */
export const mountApiDocs = (
  app: Hono,
  options: {
    basePath: string;
    enabled: boolean;
    info: ApiDocsInfo;
    security?: SecurityRules;
    document?: () => Promise<OpenApiDocument>;
  },
): void => {
  if (!options.enabled) return;

  const specPath = `${options.basePath}/docs/openapi.json`;
  let built: Promise<OpenApiDocument> | undefined;
  const documentOf =
    options.document ??
    ((): Promise<OpenApiDocument> =>
      (built ??= buildOpenApiDocument(app, options.info, options.security)));

  app.get(specPath, async (c) => c.json(await documentOf()));
  app.get(
    `${options.basePath}/docs`,
    Scalar({ url: specPath, pageTitle: options.info.title, cdn: SCALAR_BUNDLE_URL }),
  );
};
