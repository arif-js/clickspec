import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { writeBundle, harSchema, type Bundle } from 'clickspec-generator';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export function hasBrowser(): boolean {
  try {
    const req = createRequire(path.join(repoRoot, 'noop.js'));
    const core = req('playwright-core') as { chromium: { executablePath(): string } };
    return existsSync(core.chromium.executablePath());
  } catch {
    return false;
  }
}

export interface FixtureApp {
  url: string;
  broken: Set<string>;
  close(): Promise<void>;
}

function page(name: string, broken: boolean): string {
  return `<!doctype html><html><head><title>${name}</title><style>
body { font-family: sans-serif; margin: 24px; }
button { background: ${broken ? '#d33' : '#2563eb'}; color: white; border: 0; padding: 8px 16px; }
</style></head><body>
<h1>Page ${name}</h1>
<p>Now: <span id="now"></span></p>
<button type="button" id="load">Load</button>
<ul id="items"></ul>
<script>
document.getElementById('now').textContent = new Date().toISOString();
document.getElementById('load').addEventListener('click', async () => {
  const res = await fetch('/api/items?page=${name}');
  const data = await res.json();
  document.getElementById('items').innerHTML = data.items.map((i) => '<li>' + i + '</li>').join('');
});
</script></body></html>`;
}

export async function startFixtureApp(): Promise<FixtureApp> {
  const broken = new Set<string>();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname.startsWith('/api/items')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: ['live data that differs', String(Date.now())] }));
      return;
    }
    const name = url.pathname.replace(/^\//, '') || 'a';
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(page(name, broken.has(name)));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    broken,
    close: () => new Promise((r) => server.close(() => r()))
  };
}

export function fixtureBundle(origin: string, name: string): Bundle {
  return {
    version: 1,
    meta: {
      name: `Load items ${name}`,
      startUrl: `${origin}/${name}`,
      recordedAt: 1766534400000,
      viewport: { width: 800, height: 600 },
      locale: 'en-US',
      timezone: 'UTC',
      seed: 1,
      maskRegions: [],
      warnings: []
    },
    steps: [
      { id: 's1', t: 0, type: 'navigate', pageId: 'p1', url: `${origin}/${name}` },
      { id: 's2', t: 1000, type: 'click', pageId: 'p1', target: { candidates: [{ kind: 'role', value: 'button', name: 'Load' }, { kind: 'css', value: '#load' }], tag: 'button' } }
    ],
    har: harSchema.parse({
      log: {
        entries: [
          {
            startedDateTime: '2026-12-24T00:00:00.000Z',
            request: { method: 'GET', url: `${origin}/api/items?page=${name}` },
            response: { status: 200, headers: [{ name: 'content-type', value: 'application/json' }], content: { mimeType: 'application/json', text: JSON.stringify({ items: ['one', 'two'] }) } }
          }
        ]
      }
    }),
    screenshots: []
  };
}

/** A throwaway user project with @playwright/test linked in and one recording per name. */
export function makeProject(origin: string, names: string[]): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'clickspec-proj-')));
  mkdirSync(path.join(dir, 'node_modules', '@playwright'), { recursive: true });
  symlinkSync(path.join(repoRoot, 'node_modules', '@playwright', 'test'), path.join(dir, 'node_modules', '@playwright', 'test'));
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'sample-user-project', private: true }));
  mkdirSync(path.join(dir, 'clickspec', 'recordings'), { recursive: true });
  for (const n of names) writeFileSync(path.join(dir, 'clickspec', 'recordings', `${n}.zip`), writeBundle(fixtureBundle(origin, n)));
  return dir;
}
