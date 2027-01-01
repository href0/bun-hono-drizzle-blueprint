import { describe, expect, it } from 'bun:test';
import { canReadProcessMemory, residentBytesOf } from './process-memory';

describe('process memory (D136)', () => {
  it.skipIf(process.platform !== 'linux')('Linux tells the resident memory of a process', () => {
    expect(canReadProcessMemory()).toBe(true);
    const bytes = residentBytesOf(process.pid) ?? 0;
    expect(bytes).toBeGreaterThan(1024 * 1024);
    expect(bytes).toBeLessThan(64 * 1024 * 1024 * 1024);
  });

  it('a process that is gone, or a system without /proc, tells nothing', () => {
    expect(residentBytesOf(2 ** 30)).toBeUndefined();
  });
});
