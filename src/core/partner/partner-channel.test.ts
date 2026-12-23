import { describe, expect, it } from 'bun:test';
import { runWithRequestContext, type RequestContext } from '../context/request-context';
import { getAuthenticatedPartner, setAuthenticatedPartner } from './partner-context';
import { partnerChannel } from './partner-channel';

const context = (): RequestContext => ({
  requestId: 'r',
  locale: 'en',
  clientIp: 'unknown',
  actor: 'anonymous',
});
const channel = partnerChannel({ lookup: () => Promise.resolve(null) });

describe('partnerChannel', () => {
  it('is verified only in the request whose partner was recorded', () => {
    const [verified, other] = [context(), context()];
    runWithRequestContext(verified, () => {
      expect(channel.isVerified()).toBe(false);
      setAuthenticatedPartner({ code: 'acme' });
      expect(channel.isVerified()).toBe(true);
      expect(verified.actor).toBe('partner:acme');
    });
    runWithRequestContext(other, () => {
      expect(channel.isVerified()).toBe(false);
      expect(getAuthenticatedPartner()).toBeUndefined();
    });
  });

  it('is not verified, and records nobody, outside a request', () => {
    expect(channel.isVerified()).toBe(false);
    expect(() => {
      setAuthenticatedPartner({ code: 'acme' });
    }).toThrow('outside of a request context');
  });
});
