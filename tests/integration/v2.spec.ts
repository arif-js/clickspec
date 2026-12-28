import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { fromReport, runTests } from '../../packages/cli/dist/index.js';
import { FlowSessionManager } from '../../packages/mcp/dist/flow-session.js';
import { REPORT_EMBED_ID, SUPPORT_FILE_NAME, SUPPORT_SOURCE } from '../../packages/generator/dist/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');

function makeTempProject(): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'clickspec-v2-int-')));
  mkdirSync(path.join(dir, 'node_modules', '@playwright'), { recursive: true });
  symlinkSync(path.join(repoRoot, 'node_modules', '@playwright', 'test'), path.join(dir, 'node_modules', '@playwright', 'test'));
  const testDir = path.join(dir, 'tests', 'clickspec');
  mkdirSync(testDir, { recursive: true });
  writeFileSync(path.join(testDir, SUPPORT_FILE_NAME), SUPPORT_SOURCE);
  writeFileSync(
    path.join(testDir, 'playwright.config.ts'),
    `import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.',
  retries: 0,
  reporter: [['json', { outputFile: process.env.CLICKSPEC_JSON ?? '.clickspec/last-run.json' }]],
  projects: [{ name: 'chromium' }]
});\n`
  );
  return dir;
}

test('v2.1-6: cs.locate heals renamed testid, waits for async render, rejects role mismatch and ambiguous fallbacks, and obeys CLICKSPEC_NO_HEAL=1', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (req.url === '/async') {
      res.end(`<!doctype html><html><body><div id="mount"></div>
        <script>setTimeout(() => { document.getElementById('mount').innerHTML = '<button data-testid="delayed-btn">Ready</button>'; }, 180);</script>
      </body></html>`);
      return;
    }
    if (req.url === '/role-mismatch') {
      res.end(`<!doctype html><html><body><div class="fake-btn">Save</div><a href="#x">LinkSave</a></body></html>`);
      return;
    }
    if (req.url === '/ambiguous') {
      res.end(`<!doctype html><html><body><button>Delete</button><button>Delete</button></body></html>`);
      return;
    }
    res.end(`<!doctype html><html><body><button data-testid="renamed-add" onclick="document.body.dataset.clicked='1'">Add item</button></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;
  const dir = makeTempProject();

  try {
    const specFile = path.join(dir, 'tests', 'clickspec', 'heal.spec.ts');
    writeFileSync(
      specFile,
      `import { test, expect } from '@playwright/test';
import { cs } from './clickspec.support';

test('heals renamed testid', async ({ page }) => {
  await page.goto('${base}/');
  await (await cs.locate(page, 's1', [page.getByTestId('old-add'), page.getByRole('button', { name: 'Add item', exact: true })], { labels: ["page.getByTestId('old-add')", "page.getByRole('button', { name: 'Add item', exact: true })"], role: 'button' })).click();
  await expect(page.locator('body')).toHaveAttribute('data-clicked', '1');
});

test('waits for async primary without false heal', async ({ page }) => {
  await page.goto('${base}/async');
  await (await cs.locate(page, 's2', [page.getByTestId('delayed-btn'), page.getByText('Ready', { exact: true })], { labels: ["page.getByTestId('delayed-btn')", "page.getByText('Ready', { exact: true })"], role: 'button' })).click();
});
`
    );

    const healsFile = path.join(dir, 'test-results', 'clickspec', 'heals.json');
    const passRun = await runTests({ root: dir, quiet: true, env: { CLICKSPEC_HEALS_FILE: healsFile } });
    expect(passRun.ok).toBe(true);
    expect(passRun.passed).toBe(2);
    const notes = JSON.parse(readFileSync(healsFile, 'utf8')) as { step: string; to: string }[];
    expect(notes).toHaveLength(1);
    expect(notes[0]?.step).toBe('s1');

    // CLICKSPEC_NO_HEAL=1 makes the healed test fail
    const strictRun = await runTests({ root: dir, quiet: true, grep: 'heals renamed testid', env: { CLICKSPEC_NO_HEAL: '1' } });
    expect(strictRun.ok).toBe(false);

    // Role mismatch (div and link must NOT heal a recorded button) and ambiguous fallback (2 buttons) must fail
    writeFileSync(
      path.join(dir, 'tests', 'clickspec', 'reject.spec.ts'),
      `import { test } from '@playwright/test';
import { cs } from './clickspec.support';

test('rejects div and link when role is button', async ({ page }) => {
  await page.goto('${base}/role-mismatch');
  await (await cs.locate(page, 's-role', [page.getByTestId('missing'), page.getByText('Save', { exact: true }), page.getByText('LinkSave', { exact: true })], { role: 'button' })).click();
});

test('rejects ambiguous fallback matching two buttons', async ({ page }) => {
  await page.goto('${base}/ambiguous');
  await (await cs.locate(page, 's-ambig', [page.getByTestId('missing'), page.getByRole('button', { name: 'Delete', exact: true })], { role: 'button' })).click();
});
`
    );
    const rejectRun = await runTests({ root: dir, quiet: true, files: ['tests/clickspec/reject.spec.ts'] });
    expect(rejectRun.ok).toBe(false);
    expect(rejectRun.failed).toBe(2);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v2.8-12: FlowSessionManager blocks link-click navigation to disallowed origin and writes notes.json for textVisible checks', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body>
      <a href="http://example.org/phish">Leave site</a>
      <button onclick="document.getElementById('msg').textContent='Saved ok'">Save</button>
      <p id="msg"></p>
    </body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const dir = makeTempProject();
  const mgr = new FlowSessionManager(dir);

  try {
    await mgr.startFlow({ url: `http://127.0.0.1:${port}/`, name: 'safe-flow', headless: true });
    const snap = await mgr.pageSnapshot();
    const evilRef = snap.refs.find((r) => r.name === 'Leave site')!.ref;
    const saveRef = snap.refs.find((r) => r.name === 'Save')!.ref;

    await expect(mgr.act({ action: 'click', ref: evilRef })).rejects.toThrow(/not in allowOrigins/);
    await mgr.act({ action: 'click', ref: saveRef });
    await mgr.addCheck({ kind: 'textVisible', value: 'Saved ok' });
    const done = await mgr.finishFlow('safe-flow');
    expect(done.notesFile).toBe('clickspec/recordings/safe-flow.notes.json');
    expect(existsSync(path.join(dir, done.notesFile!))).toBe(true);
  } finally {
    await mgr.cancelFlow();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v2.17-18 & 21-22: fromReport fails before backend fix and passes after fix; replayWebSockets replays offline', async () => {
  let fixed = false;
  const server = http.createServer((req, res) => {
    if (req.url === '/api/checkout') {
      res.writeHead(fixed ? 200 : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify(fixed ? { ok: true } : { error: 'crash' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body>
      <button data-testid="pay" onclick="fetch('/api/checkout', { method: 'POST' })">Pay</button>
    </body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const baseURL = `http://127.0.0.1:${port}`;
  const dir = makeTempProject();

  try {
    const reportObj = {
      schemaVersion: 1,
      meta: { id: 'cart-500', kind: 'report', createdAt: '2026-12-28T00:00:00.000Z', startedAt: 1766534400000, endedAt: 1766534405000, generator: { name: 'reportthebug', version: '0.2.0' }, title: 'Checkout 500' },
      environment: { url: `${baseURL}/`, userAgent: 'Chrome', browser: { name: 'Chrome', version: '130' }, os: { name: 'Linux', version: '' }, screen: { width: 1920, height: 1080, pixelRatio: 1 }, viewport: { width: 1280, height: 720 }, language: 'en-US', timezone: 'UTC' },
      steps: [
        { id: '1', t: 1766534400100, type: 'navigate', url: `${baseURL}/` },
        { id: '2', t: 1766534400500, type: 'click', url: `${baseURL}/`, target: { tag: 'button', locators: [{ kind: 'testid', value: 'pay', matches: 1 }] } }
      ],
      console: [],
      network: [{ id: 'n1', t: 1766534400600, type: 'fetch', method: 'POST', url: `${baseURL}/api/checkout`, status: 500, requestHeaders: {}, responseHeaders: {} }],
      redaction: { maskInputs: true, maskAllText: false }
    };
    const b64 = gzipSync(Buffer.from(JSON.stringify(reportObj))).toString('base64');
    const reportFile = path.join(dir, 'cart.report.html');
    writeFileSync(reportFile, `<!doctype html><html><body><script id="${REPORT_EMBED_ID}" type="application/x-reportthebug+gzip">${b64}</script></body></html>`);

    const before = await fromReport({ root: dir, report: 'cart.report.html', baseURL, fixCheck: true, quiet: true });
    expect(before.beforeFix?.status).toBe('failed');
    expect(before.fixme).toBe(false);

    // Apply the backend fix: now the exact same generated test passes!
    fixed = true;
    const after = await runTests({ root: dir, quiet: true, files: [path.relative(dir, before.testFile)] });
    expect(after.ok).toBe(true);

    // WebSocket offline replay test (no live WS server running on port 59999!)
    writeFileSync(
      path.join(dir, 'tests', 'clickspec', 'ws.spec.ts'),
      `import { test, expect } from '@playwright/test';
import { cs } from './clickspec.support';

test('replays recorded WebSocket messages with no live server', async ({ page }) => {
  await cs.replayWebSockets(page, [{
    url: 'ws://127.0.0.1:59999/chat',
    messages: [
      { t: 0, direction: 'received', data: 'welcome' },
      { t: 10, direction: 'sent', data: 'ping' },
      { t: 20, direction: 'received', data: 'pong' }
    ]
  }]);
  await page.goto('${baseURL}/');
  const log = await page.evaluate(async () => {
    return await new Promise<string[]>((resolve) => {
      const seen: string[] = [];
      const ws = new WebSocket('ws://127.0.0.1:59999/chat');
      ws.onmessage = (e) => {
        seen.push(String(e.data));
        if (e.data === 'welcome') ws.send('ping');
        if (e.data === 'pong') resolve(seen);
      };
    });
  });
  expect(log).toEqual(['welcome', 'pong']);
});
`
    );
    const wsRun = await runTests({ root: dir, quiet: true, files: ['tests/clickspec/ws.spec.ts'] });
    expect(wsRun.ok).toBe(true);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
