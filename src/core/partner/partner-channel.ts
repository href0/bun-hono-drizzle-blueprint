import { PARTNER_HEADERS } from '../../utils/partner-signature.util';
import type { InboundChannel } from '../security/inbound-channel';
import { partnerAuth, type PartnerCredentialLookup } from './partner-auth';
import { getAuthenticatedPartner } from './partner-context';
import { PARTNER_ERRORS } from './partner.errors';

/**
 * The partner gateway as a channel of the application (`INBOUND_CHANNELS`, `src/app.ts`): every
 * route under `<API_BASE_PATH>/v1/partner` is authenticated by a signed request (HMAC, spec v1),
 * never by an access token. `lookup` finds the credential of an API key.
 */
export const partnerChannel = ({
  lookup,
}: {
  lookup: PartnerCredentialLookup;
}): InboundChannel => ({
  prefix: '/partner',
  guard: (basePath) => partnerAuth({ basePath, lookup }),
  isVerified: () => getAuthenticatedPartner() !== undefined,
  securitySchemes: {
    partnerKey: { type: 'apiKey', in: 'header', name: PARTNER_HEADERS.KEY },
    partnerTimestamp: {
      type: 'apiKey',
      in: 'header',
      name: PARTNER_HEADERS.TIMESTAMP,
      description: 'Unix epoch milliseconds',
    },
    partnerNonce: {
      type: 'apiKey',
      in: 'header',
      name: PARTNER_HEADERS.NONCE,
      description: '16-64 of [A-Za-z0-9_-], single use',
    },
    partnerSignature: {
      type: 'apiKey',
      in: 'header',
      name: PARTNER_HEADERS.SIGNATURE,
      description: 'HMAC-SHA256 hex of the canonical request (signing spec v1)',
    },
  },
  errors: [
    {
      status: 401,
      codes: [
        PARTNER_ERRORS.PARTNER_HEADERS_MISSING,
        PARTNER_ERRORS.PARTNER_INVALID_KEY,
        PARTNER_ERRORS.PARTNER_REPLAY_REJECTED,
        PARTNER_ERRORS.PARTNER_SIGNATURE_INVALID,
      ],
    },
    {
      status: 403,
      codes: [PARTNER_ERRORS.PARTNER_IP_FORBIDDEN, PARTNER_ERRORS.PARTNER_ROUTE_FORBIDDEN],
    },
  ],
});
