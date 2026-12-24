import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

export const PLANS_DIR = 'docs/plans';

/** How plans are written: the project keeps it for its own plans. */
const PLANS_GUIDE = 'README.md';

/**
 * The work plans a fresh clone carries (D111): the boilerplate's unfinished work, not the project's.
 * Kept, they would tell an agent in the new project to go on with it (`.agents/AGENTS.md` → *Work
 * Plans*). `bun run setup` removes them the first time only, so a plan the project writes
 * afterwards is never touched; one written before setup goes too (the dry run lists every file). A decision the code cites must therefore have its row in `docs/decisions.md`
 * before a release; `bun run acceptance` runs the project's own documentation tests to prove it.
 */
export const boilerplatePlans = (rootDir: string): string[] => {
  const dir = resolve(rootDir, PLANS_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name !== PLANS_GUIDE)
    .sort()
    .map((name) => `${PLANS_DIR}/${name}`);
};
