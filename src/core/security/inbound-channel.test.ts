import { describe, expect, it } from 'bun:test';
import { inboundChannelOf, type InboundChannel } from './inbound-channel';

const channel = (prefix: string): InboundChannel => ({
  prefix,
  guard: () => (_c, next) => next(),
  isVerified: () => false,
  securitySchemes: {},
  errors: [],
});
const channels = [channel('/devices'), channel('/kiosk')];
const prefixOf = (path: string): string | undefined => inboundChannelOf(channels, path)?.prefix;

describe('inboundChannelOf', () => {
  it('is the prefix and everything below it, on segment boundaries', () => {
    expect(prefixOf('/devices')).toBe('/devices');
    expect(prefixOf('/devices/ping')).toBe('/devices');
    expect(prefixOf('/devices/orders/{id}')).toBe('/devices');
    expect(prefixOf('/kiosk/orders/42')).toBe('/kiosk');
    for (const path of ['/device', '/devices-list', '/users/devices', '/devices/../users', '/']) {
      expect(prefixOf(path)).toBeUndefined();
    }
  });
});
