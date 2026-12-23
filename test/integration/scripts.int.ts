import { describe, expect, it } from 'bun:test';
import { unique } from '../helpers/integration';

/** Scripts against the real database: what an unexpected error leaves in the terminal (D86). */

describe('bun run seed:admin', () => {
  it('a failed query is printed without its values', async () => {
    const email = `${unique('ada')}@example.com`;
    // Too long for users.full_name: PostgreSQL refuses the insert that carries the password hash.
    const name = 'Ada'.repeat(200);
    const child = Bun.spawn(['bun', 'scripts/seed-admin.ts', '--email', email, '--name', name], {
      env: { ...process.env },
      stdin: new Blob(['a-long-enough-password\n']),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    const output = stdout + stderr;

    expect(exitCode).toBe(1);
    expect(output).toContain('insert into "users"');
    expect(output).toContain('22001');
    for (const value of [email, name, '$argon2']) expect(output).not.toContain(value);
  });
});
