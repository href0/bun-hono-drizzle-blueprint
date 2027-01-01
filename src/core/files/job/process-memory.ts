import { existsSync, readFileSync } from 'node:fs';

/** Where Linux tells the memory of a process; other systems have no such file. */
const statusOf = (pid: number | 'self'): string => `/proc/${String(pid)}/status`;

/** Whether this system lets the memory of another process be read (Linux, Alpine included). */
export const canReadProcessMemory = (): boolean => existsSync(statusOf('self'));

/**
 * The resident memory of `pid` in bytes (`VmRSS`), or `undefined` when it cannot be read: the
 * process has just ended, or the system is not Linux.
 */
export const residentBytesOf = (pid: number): number | undefined => {
  let status: string;
  try {
    status = readFileSync(statusOf(pid), 'latin1');
  } catch {
    return undefined;
  }
  const kilobytes = /^VmRSS:\s+(\d+) kB$/m.exec(status)?.[1];
  return kilobytes === undefined ? undefined : Number(kilobytes) * 1024;
};
