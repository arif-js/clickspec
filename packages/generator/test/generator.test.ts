import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  BundleError,
  generateTest,
  pickLocator,
  rankCandidates,
  readBundle,
  redactHar,
  sanitizeBundle,
  scanHar,
  stripHarHeaders,
  writeBundle,
  writeProject,
  type Candidate
} from '../src/index.js';
import { entry, knownBundle } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');

describe('1. bundle round trip', () => {
  it('writes a bundle with 10 steps, 20 requests and 3 screenshots and reads it back unchanged', () => {
    const bundle = sanitizeBundle(knownBundle());
    expect(bundle.steps).toHaveLength(10);
    expect(bundle.har.log.entries).toHaveLength(20);
    expect(bundle.screenshots).toHaveLength(3);
    const back = readBundle(writeBundle(bundle));
    expect(back).toEqual(bundle);
  });

  it('refuses a bundle from a newer clickspec with a clear message', () => {
    const zip = zipSync({ 'bundle.json': strToU8(JSON.stringify({ version: 99, meta: {}, steps: [] })) });
    expect(() => readBundle(zip)).toThrow(/newer than this clickspec/);
  });

  it('refuses a file that is not a zip', () => {
    expect(() => readBundle(new Uint8Array([1, 2, 3]))).toThrow(BundleError);
  });
});

describe('2. bundle version upgrade', () => {
  it('loads a version 0 fixture and upgrades it to the current schema', () => {
    const v0 = readFileSync(path.join(here, 'fixtures', 'v0-recording.json'));
    const bundle = readBundle(zipSync({ 'recording.json': new Uint8Array(v0) }));
    expect(bundle.version).toBe(1);
    expect(bundle.meta.name).toBe('Old login');
    expect(bundle.steps.map((s) => s.type)).toEqual(['navigate', 'fill', 'press', 'click']);
    expect(bundle.steps[3]?.target?.candidates[0]).toEqual({ kind: 'testid', value: 'logout' });
    expect(bundle.har.log.entries[0]?.request.postData?.text).toBe('{"user":"a"}');
    expect(bundle.meta.warnings).toContain('Upgraded from bundle version 0');
  });
});

describe('3. locator ranking', () => {
  it('ranks data-testid over role and name, over label, over text, over CSS', () => {
    const candidates: Candidate[] = [
      { kind: 'css', value: 'button.x' },
      { kind: 'text', value: 'Save' },
      { kind: 'label', value: 'Save changes' },
      { kind: 'role', value: 'button', name: 'Save' },
      { kind: 'testid', value: 'save' }
    ];
    expect(rankCandidates(candidates).map((c) => c.kind)).toEqual(['testid', 'role', 'label', 'text', 'css']);
    expect(pickLocator({ candidates }).code).toBe("page.getByTestId('save')");
    expect(pickLocator({ candidates: candidates.slice(0, 4) }).code).toBe("page.getByRole('button', { name: 'Save', exact: true })");
    expect(pickLocator({ candidates: candidates.slice(0, 3) }).code).toBe("page.getByLabel('Save changes', { exact: true })");
    expect(pickLocator({ candidates: candidates.slice(0, 2) }).code).toBe("page.getByText('Save', { exact: true })");
  });
});

describe('4. CSS fallback warning', () => {
  it('warns when only a CSS selector is available', () => {
    const picked = pickLocator({ candidates: [{ kind: 'css', value: 'div.save-x1' }] });
    expect(picked.code).toBe("page.locator('div.save-x1')");
    expect(picked.warning).toMatch(/Only a CSS selector/);
    const gen = generateTest(sanitizeBundle(knownBundle()), { name: 'add-todo' });
    expect(gen.warnings.some((w) => w.startsWith('Step 10:') && w.includes('Only a CSS selector'))).toBe(true);
  });
});

describe('5. masking', () => {
  it('never writes password, card or user marked values into the bundle, and the test reads process.env', () => {
    const b = knownBundle();
    b.steps.push(
      { id: 's11', t: 4500, type: 'fill', pageId: 'p1', value: '4242424242424242', target: { candidates: [{ kind: 'label', value: 'Card' }], autocomplete: 'cc-number' } },
      { id: 's12', t: 4600, type: 'fill', pageId: 'p1', value: 'my-private-note', target: { candidates: [{ kind: 'label', value: 'Private note' }], masked: true } }
    );
    b.har.log.entries.push(entry('POST', 'http://localhost:4173/api/pay', 200, '{"ok":true}', JSON.stringify({ card: '4242424242424242', pw: 'hunter22' })));
    const zip = writeBundle(b);
    const text = Buffer.from(JSON.stringify(readBundle(zip))).toString();
    for (const secret of ['hunter22', '4242424242424242', 'my-private-note']) expect(text).not.toContain(secret);
    const gen = generateTest(readBundle(zip), { name: 'masked' });
    expect(gen.code).toContain("secret('TEST_PASSWORD')");
    expect(gen.code).toContain("secret('TEST_CARD_NUMBER')");
    expect(gen.code).toContain("secret('TEST_PRIVATE_NOTE')");
    expect(gen.code).not.toContain('hunter22');
    const support = readFileSync(path.join(repoRoot, 'packages/generator/src/support-template.ts'), 'utf8');
    expect(support).toContain('process.env[name]');
  });
});

describe('6. HAR redaction', () => {
  it('removes Authorization and Cookie headers and reports an email in a response body', () => {
    const har = {
      log: {
        version: '1.2',
        creator: { name: 'clickspec', version: '0.1.0' },
        entries: [
          entry('GET', 'http://x.test/api/me', 200, '{"email":"jane.doe@example.org","name":"Jane"}', undefined, [
            { name: 'Authorization', value: 'Bearer abc' },
            { name: 'Cookie', value: 'sid=1' },
            { name: 'Accept', value: 'application/json' }
          ])
        ]
      }
    };
    const stripped = stripHarHeaders(har);
    expect(stripped.log.entries[0]?.request.headers.map((h) => h.name)).toEqual(['Accept']);
    const findings = scanHar(stripped);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ kind: 'email', where: 'response', url: 'http://x.test/api/me' });
    expect(findings[0]?.sample).not.toBe('jane.doe@example.org');
    expect(JSON.stringify(redactHar(stripped))).not.toContain('jane.doe@example.org');
  });
});

describe('7. code generation snapshot', () => {
  it('turns a known bundle into the expected spec file', () => {
    const gen = generateTest(sanitizeBundle(knownBundle()), { name: 'Add a todo', ignoreFields: ['requestId'] });
    expect(gen.fileName).toBe('add-a-todo.spec.ts');
    const expectedFile = path.join(here, 'fixtures', 'add-a-todo.spec.ts.txt');
    if (process.env.UPDATE_SNAPSHOTS === '1') writeFileSync(expectedFile, gen.code);
    expect(gen.code).toBe(readFileSync(expectedFile, 'utf8'));
  });
});

describe('8. generated code compiles', () => {
  it('passes tsc --noEmit', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'clickspec-tsc-'));
    const b = knownBundle();
    b.steps.push(
      { id: 's11', t: 5000, type: 'click', pageId: 'p1', target: { candidates: [{ kind: 'text', value: 'Help' }] } },
      { id: 's12', t: 5100, type: 'newPage', pageId: 'p2', url: 'http://localhost:4173/help' },
      { id: 's13', t: 5200, type: 'click', pageId: 'p2', framePath: ['iframe#news'], target: { candidates: [{ kind: 'role', value: 'button', name: 'Join' }] } },
      { id: 's14', t: 5300, type: 'upload', pageId: 'p2', files: ['cv.pdf'], target: { candidates: [{ kind: 'label', value: 'CV' }] } },
      { id: 's15', t: 5400, type: 'drag', pageId: 'p2', target: { candidates: [{ kind: 'testid', value: 'card' }] }, dropTarget: { candidates: [{ kind: 'testid', value: 'done' }] } },
      { id: 's16', t: 5500, type: 'hover', pageId: 'p2', target: { candidates: [{ kind: 'text', value: 'Menu' }] } },
      { id: 's17', t: 5600, type: 'click', pageId: 'p2', position: { x: 10, y: 20 }, confidence: 'low', target: { candidates: [{ kind: 'css', value: 'canvas' }], tag: 'canvas' } }
    );
    const result = writeProject(b, { root: dir, name: 'compile me' });
    const login = knownBundle();
    login.meta.setup = true;
    login.meta.name = 'login';
    writeProject(login, { root: dir, name: 'login' });
    mkdirSync(path.join(dir, 'node_modules', '@playwright'), { recursive: true });
    symlinkSync(path.join(repoRoot, 'node_modules', '@playwright', 'test'), path.join(dir, 'node_modules', '@playwright', 'test'));
    mkdirSync(path.join(dir, 'node_modules', '@types'), { recursive: true });
    symlinkSync(path.join(repoRoot, 'node_modules', '@types', 'node'), path.join(dir, 'node_modules', '@types', 'node'));
    writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'nodenext', moduleResolution: 'nodenext', strict: true, noEmit: true, skipLibCheck: true, esModuleInterop: true, types: ['node'] }, include: ['tests'] })
    );
    const tsc = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');
    execFileSync(process.execPath, [tsc, '-p', dir], { stdio: 'pipe' });
    expect(readFileSync(result.testFile, 'utf8')).toContain("context.waitForEvent('page')");
  });
});
