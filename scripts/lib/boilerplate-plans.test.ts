import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boilerplatePlans, PLANS_DIR } from './boilerplate-plans';

describe('boilerplatePlans', () => {
  const roots: string[] = [];
  const project = (files: readonly string[]): string => {
    const root = mkdtempSync(join(tmpdir(), 'boilerplate-plans-'));
    roots.push(root);
    mkdirSync(join(root, PLANS_DIR), { recursive: true });
    for (const file of files) writeFileSync(join(root, PLANS_DIR, file), '# x\n');
    return root;
  };

  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('names every plan, whatever its state, and keeps the guide', () => {
    const root = project(['README.md', '2026-02-01-b-plan.md', '2026-01-01-a-plan.md']);
    expect(boilerplatePlans(root)).toEqual([
      'docs/plans/2026-01-01-a-plan.md',
      'docs/plans/2026-02-01-b-plan.md',
    ]);
  });

  it('finds nothing when only the guide is there, or no folder at all', () => {
    expect(boilerplatePlans(project(['README.md']))).toEqual([]);
    expect(boilerplatePlans(join(project([]), 'missing'))).toEqual([]);
  });
});
