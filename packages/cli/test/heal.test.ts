import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyHeals, proposeHeals, type HealNote } from '../src/heal.js';

describe('v2 phase 1: self-healing proposals and approval', () => {
  it('groups repeated heals, skips edited lines, and rewrites only approved lines', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'clickspec-heal-'));
    const testDir = path.join(root, 'tests', 'clickspec');
    mkdirSync(testDir, { recursive: true });
    const specFile = path.join(testDir, 'todo.spec.ts');
    writeFileSync(
      specFile,
      [
        `import { test } from '@playwright/test';`,
        `  await (await cs.locate(page, 's2', [page.getByTestId('old-add'), page.getByRole('button', { name: 'Add', exact: true })], { labels: ['page.getByTestId(\\'old-add\\')', 'page.getByRole(\\'button\\', { name: \\'Add\\', exact: true })'], role: 'button' })).click();`,
        `  await (await cs.locate(page, 's3', [page.getByTestId('edited-by-human'), page.getByText('Save', { exact: true })], { labels: ['page.getByTestId(\\'edited-by-human\\')', 'page.getByText(\\'Save\\', { exact: true })'] })).click();`
      ].join('\n') + '\n'
    );
    const healsFile = path.join(root, 'heals.json');
    const notes: HealNote[] = [
      {
        test: 'todo',
        step: 's2',
        file: specFile,
        from: `page.getByTestId('old-add')`,
        to: `page.getByRole('button', { name: 'Add', exact: true })`,
        matched: 1,
        role: 'button',
        at: new Date().toISOString()
      },
      {
        test: 'todo',
        step: 's2',
        file: specFile,
        from: `page.getByTestId('old-add')`,
        to: `page.getByRole('button', { name: 'Add', exact: true })`,
        matched: 1,
        role: 'button',
        at: new Date().toISOString()
      },
      {
        test: 'todo',
        step: 's3',
        file: specFile,
        from: `page.getByTestId('missing-before-edit')`,
        to: `page.getByText('Save', { exact: true })`,
        matched: 1,
        at: new Date().toISOString()
      }
    ];
    writeFileSync(healsFile, JSON.stringify(notes, null, 2));

    const proposals = proposeHeals(root, healsFile);
    expect(proposals).toHaveLength(2);
    expect(proposals[0]).toMatchObject({ step: 's2', count: 2, status: 'ready' });
    expect(proposals[1]).toMatchObject({ step: 's3', status: 'skipped' });

    const beforeApply = readFileSync(specFile, 'utf8');
    expect(beforeApply).toContain(`[page.getByTestId('old-add')`);

    const applied = applyHeals(proposals);
    expect(applied.applied).toHaveLength(1);
    expect(applied.skipped).toHaveLength(1);
    const afterApply = readFileSync(specFile, 'utf8');
    expect(afterApply).toContain(`[page.getByRole('button', { name: 'Add', exact: true }), page.getByTestId('old-add')]`);
    expect(afterApply).toContain(`page.getByTestId('edited-by-human')`);
  });
});
