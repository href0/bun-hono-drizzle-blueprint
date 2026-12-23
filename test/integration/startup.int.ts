import { describe, expect, it } from 'bun:test';

/** The real server (`src/index.ts`) on a database it cannot work with. */

describe('server startup', () => {
  it('a database without tables: one fatal log line that says what to do, exit code 1', async () => {
    // Another search_path hides every table: what a database looks like before db:migrate.
    const url = new URL(process.env.DATABASE_URL ?? '');
    url.searchParams.set('search_path', 'pg_temp');
    const child = Bun.spawn(['bun', 'src/index.ts'], {
      env: { ...process.env, DATABASE_URL: url.toString(), LOG_LEVEL: 'info' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);

    expect(exitCode).toBe(1);
    expect(stderr).toBe('');
    expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? '')).toMatchObject({
      level: 60,
      err: expect.stringContaining('relation "permissions" does not exist'),
      msg: expect.stringContaining('bun run db:migrate'),
    });
  });
});
