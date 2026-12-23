import { defineErrorCodes } from '../errors';

/** Why the partner gateway refuses a request (D101, D103). */
export const PARTNER_ERRORS = defineErrorCodes({
  PARTNER_HEADERS_MISSING: {
    type: 'UNAUTHORIZED',
    meaning: {
      id: 'Header `x-partner-*` tidak ada atau formatnya salah',
      en: 'An `x-partner-*` header is missing or malformed',
    },
  },
  PARTNER_INVALID_KEY: {
    type: 'UNAUTHORIZED',
    meaning: {
      id: 'API key partner tidak dikenal atau nonaktif',
      en: 'Unknown or inactive partner API key',
    },
  },
  PARTNER_REPLAY_REJECTED: {
    type: 'UNAUTHORIZED',
    meaning: {
      id: 'Timestamp di luar toleransi atau nonce sudah dipakai',
      en: 'Timestamp outside the tolerance, or nonce already used',
    },
  },
  PARTNER_SIGNATURE_INVALID: {
    type: 'UNAUTHORIZED',
    meaning: { id: 'Signature partner tidak cocok', en: 'The partner signature does not match' },
  },
  PARTNER_IP_FORBIDDEN: {
    type: 'FORBIDDEN',
    meaning: {
      id: 'IP pemanggil tidak ada di `ip_whitelist` partner',
      en: 'The caller IP is not in the partner `ip_whitelist`',
    },
  },
  PARTNER_ROUTE_FORBIDDEN: {
    type: 'FORBIDDEN',
    meaning: {
      id: 'Route tidak termasuk `allowed_routes` partner (atau khusus partner lain)',
      en: 'The route is not in the partner `allowed_routes` (or reserved for another partner)',
    },
  },
});
