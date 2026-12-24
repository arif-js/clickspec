import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { generate, runTests } from '../../packages/cli/dist/index.js';
import { bundlePath, startSample, userProject, type SampleName } from './helpers.js';

test.describe.configure({ mode: 'serial' });

const port = { todo: 5173, shop: 5280, forms: 5300 } as const;

async function project(recordings: string[]) {
  const dir = userProject();
  for (const r of recordings) copyFileSync(bundlePath(r), path.join(dir, 'clickspec', 'recordings', `${r}.zip`));
  return dir;
}

async function withSample<T>(name: SampleName, env: Record<string, string>, fn: (url: string) => Promise<T>): Promise<T> {
  const app = await startSample(name, env, port[name]);
  try {
    return await fn(app.url);
  } finally {
    await app.stop();
  }
}

const results: Record<string, string> = {};

for (const [name, sample, ignore] of [
  ['todo', 'todo', []],
  ['shop', 'shop', ['orderId']],
  ['apply', 'forms', ['requestId']]
] as const) {
  test(`10. ${name}: the generated test passes 10 runs in a row`, async () => {
    const dir = await project([name]);
    const r = await withSample(sample, {}, (url) =>
      generate({ root: dir, recording: `clickspec/recordings/${name}.zip`, baseURL: url, ignoreFields: [...ignore], flakeRuns: 10, quiet: true })
    );
    expect(r.flakeCheck, JSON.stringify(r.warnings)).toMatchObject({ runs: 10, passed: 10, kept: true });
    expect(r.baselines.length).toBeGreaterThan(0);
    results[name] = dir;
  });
}

test('11. a deliberate CSS change fails the screenshot check', async () => {
  const dir = results.todo!;
  for (const mode of ['css', 'layout']) {
    const run = await withSample('todo', { SAMPLE_BREAK: mode }, (url) => runTests({ root: dir, quiet: true, env: { CLICKSPEC_BASE_URL: url } }));
    expect(run.ok, mode).toBe(false);
    expect(run.tests[0]?.screenshotMismatch, mode).toBe(true);
    expect(run.tests[0]?.failingStep, mode).toMatch(/Check the screen/);
  }
  const clean = await withSample('todo', {}, (url) => runTests({ root: dir, quiet: true, env: { CLICKSPEC_BASE_URL: url } }));
  expect(clean.ok).toBe(true);
});

test('12. a changed timestamp on the page does not fail, because the clock is frozen', async () => {
  const dir = results.apply!;
  const code = readFileSync(path.join(dir, 'tests', 'clickspec', 'apply.spec.ts'), 'utf8');
  expect(code).toContain('recordedAt:');
  for (let i = 0; i < 2; i++) {
    const run = await withSample('forms', {}, (url) => runTests({ root: dir, quiet: true, env: { CLICKSPEC_BASE_URL: url } }));
    expect(run.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 1500));
  }
});

test('13. a request that is not in the recording fails with a message naming it', async () => {
  const dir = results.todo!;
  const run = await withSample('todo', { SAMPLE_BREAK: 'newapi' }, (url) => runTests({ root: dir, quiet: true, env: { CLICKSPEC_BASE_URL: url } }));
  expect(run.ok).toBe(false);
  expect(run.tests[0]?.unmatchedRequests).toContain('GET /api/stats');
  expect(run.tests[0]?.error).toContain('Request not in the recording: GET /api/stats');
});

test('14. a POST with a unique request id matches only when the field is ignored', async () => {
  const withoutIgnore = await project(['apply']);
  const r = await withSample('forms', {}, (url) =>
    generate({ root: withoutIgnore, recording: 'clickspec/recordings/apply.zip', baseURL: url, flakeRuns: 1, keepFlaky: true, quiet: true })
  );
  expect(r.flakeCheck?.passed).toBe(0);
  const run = await withSample('forms', {}, (url) => runTests({ root: withoutIgnore, quiet: true, env: { CLICKSPEC_BASE_URL: url } }));
  expect(run.tests[0]?.unmatchedRequests).toContain('POST /api/apply');
  const ok = await withSample('forms', {}, (url) => runTests({ root: results.apply!, quiet: true, env: { CLICKSPEC_BASE_URL: url } }));
  expect(ok.ok).toBe(true);
});

test('15. a setup step signs in with env credentials, saves storage state, and later tests reuse it', async () => {
  const dir = await project(['login', 'account']);
  const env = { TEST_USERNAME: 'tester@example.com', TEST_PASSWORD: 'correct horse' };
  Object.assign(process.env, env);
  await withSample('forms', {}, async (url) => {
    const setup = await generate({ root: dir, recording: 'clickspec/recordings/login.zip', baseURL: url, setup: true, quiet: true });
    expect(path.basename(setup.testFile)).toBe('login.setup.ts');
    const acct = await generate({ root: dir, recording: 'clickspec/recordings/account.zip', baseURL: url, auth: 'login', flakeRuns: 3, quiet: true });
    expect(acct.flakeCheck?.passed).toBe(3);
    const code = readFileSync(acct.testFile, 'utf8');
    expect(code).toContain(".clickspec/auth/login.json");
    expect(code).not.toContain("goto('/login')");
    const setupCode = readFileSync(setup.testFile, 'utf8');
    expect(setupCode).toContain("secret('TEST_PASSWORD')");
    expect(setupCode).toContain("secret('TEST_USERNAME')");
    expect(setupCode).not.toContain('correct horse');
    const run = await runTests({ root: dir, quiet: true, env: { CLICKSPEC_BASE_URL: url } });
    expect(run.ok, run.output.slice(-2000)).toBe(true);
    expect(run.tests.map((t) => t.project).sort()).toEqual(['chromium', 'setup']);
    const state = JSON.parse(readFileSync(path.join(dir, '.clickspec', 'auth', 'login.json'), 'utf8')) as { origins: { localStorage: { name: string }[] }[] };
    expect(state.origins.some((o) => o.localStorage.some((l) => l.name === 'token'))).toBe(true);
  });
});

test('16. an iframe step and a new tab step both replay', async () => {
  const code = readFileSync(path.join(results.apply!, 'tests', 'clickspec', 'apply.spec.ts'), 'utf8');
  expect(code).toContain(".frameLocator('iframe#newsletter')");
  expect(code).toContain("context.waitForEvent('page')");
  expect(code).toMatch(/p2\.getByRole\('button', \{ name: 'Mark helpful'/);
});

test('17. a file upload step uses setInputFiles with the fixture placeholder', async () => {
  const dir = results.apply!;
  const code = readFileSync(path.join(dir, 'tests', 'clickspec', 'apply.spec.ts'), 'utf8');
  expect(code).toContain(".setInputFiles([path.join(dir, 'fixtures', 'files', 'resume.txt')])");
  expect(existsSync(path.join(dir, 'tests', 'clickspec', 'fixtures', 'files', 'resume.txt'))).toBe(true);
});
