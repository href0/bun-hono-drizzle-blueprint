import { writePdfJob } from '../pdf/write-pdf-job';
import { readXlsxJob } from '../spreadsheet/read-xlsx-job';
import type { Job } from './job-process';

/** Every job the runner may start, by name. A new one gets its entry here. */
export const JOBS = {
  'read-xlsx': readXlsxJob,
  'write-pdf': writePdfJob,
} as const satisfies Record<string, Job>;

export type JobName = keyof typeof JOBS;
