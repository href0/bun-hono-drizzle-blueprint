/**
 * The values the app refuses to start without, generated into a local env file that lacks them —
 * by `bun run setup` and by `bun run feature:enable` (D82). An existing value is never replaced,
 * and no value is ever printed: callers report the names only.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * The JWT secret (32+ characters) and the keyring that encrypts partner secrets (one 32-byte key,
 * `k1`). Only those `.env.example` declares are generated: a project without the partner gateway
 * has no keyring until `feature:enable partner` brings its settings back.
 */
const GENERATED_SECRETS: readonly { name: string; generate: () => string }[] = [
  { name: 'JWT_SECRET', generate: () => randomBytes(48).toString('base64url') },
  { name: 'PARTNER_SECRET_KEYS', generate: () => `k1:${randomBytes(32).toString('hex')}` },
  { name: 'PARTNER_SECRET_ACTIVE_KEY_ID', generate: () => 'k1' },
];

/**
 * Fills each generated secret that `template` (the `.env.example` text) declares and the env file
 * at `envPath` does not set (an empty or a missing line); `only` limits it to those names. Returns
 * the names it generated; `dryRun` writes nothing.
 */
export const fillGeneratedSecrets = (
  envPath: string,
  template: string,
  dryRun: boolean,
  only?: readonly string[],
): string[] => {
  let content = existsSync(envPath) ? readFileSync(envPath, 'utf-8') : '';
  const generated: string[] = [];

  for (const { name, generate } of GENERATED_SECRETS) {
    if (only !== undefined && !only.includes(name)) continue;
    if (!new RegExp(`^${name}=`, 'm').test(template)) continue;
    if (new RegExp(`^${name}=\\S`, 'm').test(content)) continue;
    const emptyLine = new RegExp(`^${name}=[ \\t]*$`, 'm');
    const line = `${name}=${generate()}`;
    content = emptyLine.test(content)
      ? content.replace(emptyLine, () => line)
      : `${content.replace(/\n?$/, '\n')}${line}\n`;
    generated.push(name);
  }

  if (generated.length > 0 && !dryRun) writeFileSync(envPath, content, 'utf-8');
  return generated;
};
