import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, statSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileFilter, generate, insideRoot, listRecordings, relativePath, update } from '../src/index.js';
import { hasBrowser, makeProject, repoRoot, startFixtureApp, type FixtureApp } from './fixture-app.js';

const bin = path.join(repoRoot, 'packages', 'cli', 'dist', 'bin.js');
let app: FixtureApp;

beforeAll(async () => {
  app = await startFixtureApp();
});
afterAll(async () => {
  await app.close();
});

describe('help', () => {
  it.each([['generate', '--help'], ['run', '-h']])('%s %s prints the usage', (...args) => {
    const r = spawnSync(process.execPath, [bin, ...args], { cwd: os.tmpdir(), encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Usage:');
  });
});

describe('18. doctor', () => {
  it('reports missing Playwright browsers and how to install them', () => {
    const project = makeProject(app.url, []);
    const empty = mkdtempSync(path.join(os.tmpdir(), 'no-browsers-'));
    const r = spawnSync(process.execPath, [bin, 'doctor'], { cwd: project, env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: empty }, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/FAIL Chromium browser: missing/);
    expect(r.stdout).toContain('npx playwright install --with-deps chromium');
  });

  it('reports a missing @playwright/test package', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'no-pw-'));
    const r = spawnSync(process.execPath, [bin, 'doctor'], { cwd: dir, encoding: 'utf8' });
    expect(r.stdout).toContain('npm install -D @playwright/test');
  });
});

describe('paths and recordings', () => {
  it('gives Playwright a filter that matches exactly the file, on every system', () => {
    const file = path.join(os.tmpdir(), 'tests', 'cart (v2) + more', 'checkout.spec.ts');
    const filter = new RegExp(fileFilter(os.tmpdir(), file), 'gi');
    expect(filter.test(file)).toBe(true);
    expect(new RegExp(filter.source, 'gi').test(file.replace('checkout.spec', 'checkout-spec'))).toBe(false);
    expect(relativePath(os.tmpdir(), file)).toBe('tests/cart (v2) + more/checkout.spec.ts');
  });

  it('lists recordings in the project', () => {
    const project = makeProject(app.url, ['a', 'b']);
    const recs = listRecordings(project);
    expect(recs.map((r) => r.name)).toEqual(['Load items a', 'Load items b']);
    expect(recs[0]?.steps).toBe(2);
  });

  it('refuses paths outside the project, also through a symlink', () => {
    const project = makeProject(app.url, []);
    expect(() => insideRoot(project, '../outside.zip')).toThrow(/outside the project/);
    expect(() => insideRoot(project, '/etc/passwd')).toThrow(/outside the project/);
    mkdirSync(path.join(project, 'links'));
    symlinkSync(os.tmpdir(), path.join(project, 'links', 'tmp'));
    expect(() => insideRoot(project, 'links/tmp/x.zip')).toThrow(/outside the project/);
    expect(insideRoot(project, 'clickspec/recordings/new.zip')).toContain(project.split(path.sep).pop()!);
  });

  it('works when the project folder is opened through a link', async () => {
    const project = makeProject(app.url, ['a']);
    const link = path.join(mkdtempSync(path.join(os.tmpdir(), 'clickspec-link-')), 'my project');
    symlinkSync(project, link);
    const r = await generate({ root: link, recording: 'clickspec/recordings/a.zip', flakeRuns: 0 });
    expect(r.testFile).toBe(path.join(project, 'tests', 'clickspec', 'load-items-a.spec.ts'));
    expect(statSync(r.testFile).isFile()).toBe(true);
    expect(listRecordings(link).map((x) => x.file)).toEqual(listRecordings(project).map((x) => x.file));
  });

  it('generate writes the test, fixture, support and config files', async () => {
    const project = makeProject(app.url, ['a']);
    const r = await generate({ root: project, recording: 'clickspec/recordings/a.zip', flakeRuns: 0 });
    expect(path.relative(project, r.testFile)).toBe(path.join('tests', 'clickspec', 'load-items-a.spec.ts'));
    for (const f of ['tests/clickspec/fixtures/load-items-a.har', 'tests/clickspec/clickspec.support.ts', 'tests/clickspec/playwright.config.ts', 'tests/clickspec/clickspec.json']) {
      expect(statSync(path.join(project, f)).isFile()).toBe(true);
    }
    const out = execFileSync(process.execPath, [bin, 'list'], { cwd: project, encoding: 'utf8' });
    expect(out).toContain('Load items a');
  });
});

describe.skipIf(!hasBrowser())('19. update', () => {
  it('writes new baselines only for tests whose screen changed', async () => {
    const project = makeProject(app.url, ['a', 'b']);
    for (const n of ['a', 'b']) {
      const r = await generate({ root: project, recording: `clickspec/recordings/${n}.zip`, flakeRuns: 2, quiet: true });
      expect(r.flakeCheck?.passed).toBe(2);
      expect(r.baselines.length).toBeGreaterThan(0);
    }
    app.broken.add('a');
    try {
      const result = await update({ root: project, quiet: true });
      expect(result.updated.length).toBe(1);
      expect(result.updated[0]).toContain('load-items-a');
    } finally {
      app.broken.delete('a');
    }
  });
});
