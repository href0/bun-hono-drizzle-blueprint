import type { LocalizedMessage } from '../i18n/translate';

export const PARTNER_MESSAGES = {
  HEADERS_MISSING: {
    id: 'Header partner tidak lengkap atau tidak valid (x-partner-key, x-partner-timestamp, x-partner-nonce, x-partner-signature)',
    en: 'Partner headers missing or malformed (x-partner-key, x-partner-timestamp, x-partner-nonce, x-partner-signature)',
  },
  INVALID_KEY: { id: 'API key partner tidak valid', en: 'Invalid partner API key' },
  REPLAY_REJECTED: {
    id: 'Permintaan ditolak: timestamp di luar batas waktu atau nonce sudah dipakai',
    en: 'Request rejected: timestamp outside the allowed window or nonce already used',
  },
  SIGNATURE_INVALID: { id: 'Signature partner tidak valid', en: 'Invalid partner signature' },
  IP_FORBIDDEN: {
    id: 'Alamat IP tidak diizinkan untuk partner ini',
    en: 'IP address not allowed for this partner',
  },
  ROUTE_FORBIDDEN: {
    id: 'Route ini tidak diizinkan untuk partner ini',
    en: 'This route is not allowed for this partner',
  },
} as const satisfies Record<string, LocalizedMessage>;
