/**
 * The entry of a job's own process (D136), started by `JobRunner` as
 * `bun job-child.ts <job> <args…>` with an empty environment.
 */
import { JOBS } from './jobs';
import { runJobProcess } from './job-process';

await runJobProcess(JOBS, Bun.argv.slice(2));
