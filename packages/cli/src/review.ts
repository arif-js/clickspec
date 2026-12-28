import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { insideRoot, projectRoot } from './commands.js';
import { readReport } from './playwright.js';

export interface ReviewItem {
  id: string;
  title: string;
  file: string;
  project: string;
  expectedPath?: string;
  actualPath?: string;
  diffPath?: string;
  status: 'pending' | 'accepted' | 'rejected' | 'error';
  error?: string;
}

export interface ReviewServerHandle {
  started: true;
  url: string;
  token: string;
  count: number;
  items: ReviewItem[];
  close(): Promise<void>;
}

export interface NoReviewHandle {
  started: false;
  count: 0;
  message: string;
}

export function collectScreenshotFailures(root: string, jsonFile?: string): ReviewItem[] {
  const reportFile = jsonFile ?? path.join(root, '.clickspec', 'last-run.json');
  const report = readReport(reportFile, root);
  const items: ReviewItem[] = [];
  for (const t of report.tests) {
    if (!t.screenshotMismatch) continue;
    const expected = t.images.find((i) => i.kind === 'expected')?.path;
    const actual = t.images.find((i) => i.kind === 'actual')?.path;
    const diff = t.images.find((i) => i.kind === 'diff')?.path;
    if (!actual) continue;
    items.push({
      id: `shot-${items.length + 1}`,
      title: t.title,
      file: t.file,
      project: t.project,
      ...(expected ? { expectedPath: expected } : {}),
      actualPath: actual,
      ...(diff ? { diffPath: diff } : {}),
      status: 'pending'
    });
  }
  return items;
}

function renderHtml(token: string, items: ReviewItem[]): string {
  const data = JSON.stringify(
    items.map((i) => ({
      id: i.id,
      title: i.title,
      file: i.file,
      project: i.project,
      hasExpected: !!i.expectedPath,
      hasActual: !!i.actualPath,
      hasDiff: !!i.diffPath,
      status: i.status
    }))
  ).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>clickspec screenshot review</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 24px; background: #0f172a; color: #e2e8f0; }
  h1 { margin: 0 0 8px; font-size: 20px; }
  .sub { color: #94a3b8; margin-bottom: 24px; font-size: 14px; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 16px; margin-bottom: 20px; }
  .head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  figure { margin: 0; }
  figcaption { font-size: 12px; color: #94a3b8; margin-bottom: 6px; }
  img { width: 100%; border-radius: 6px; border: 1px solid #334155; background: #020617; }
  button { padding: 8px 14px; border-radius: 6px; border: 0; font-weight: 600; cursor: pointer; }
  .accept { background: #16a34a; color: #fff; }
  .reject { background: #dc2626; color: #fff; }
  .close { background: #334155; color: #e2e8f0; }
  .badge { font-size: 12px; padding: 4px 8px; border-radius: 999px; background: #334155; }
  .badge.accepted { background: #166534; }
  .badge.rejected { background: #991b1b; }
  .badge.error { background: #92400e; }
</style>
</head>
<body>
  <div style="display:flex;justify-content:space-between;align-items:center">
    <div>
      <h1>clickspec screenshot review</h1>
      <div class="sub">Local review only. Only baselines you accept are updated.</div>
    </div>
    <button class="close" onclick="closeServer()">Done</button>
  </div>
  <div id="list"></div>
<script>
  const TOKEN = ${JSON.stringify(token)};
  const ITEMS = ${data};
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const imgUrl = (id, kind) => '/api/image?token=' + encodeURIComponent(TOKEN) + '&id=' + encodeURIComponent(id) + '&kind=' + encodeURIComponent(kind);
  async function act(id, action) {
    const res = await fetch('/api/' + action + '?token=' + encodeURIComponent(TOKEN), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-clickspec-token': TOKEN },
      body: JSON.stringify({ id })
    });
    const body = await res.json();
    const item = ITEMS.find((x) => x.id === id);
    if (item) { item.status = body.status || (res.ok ? action : 'error'); item.error = body.error; }
    render();
  }
  async function closeServer() {
    await fetch('/api/close?token=' + encodeURIComponent(TOKEN), { method: 'POST', headers: { 'x-clickspec-token': TOKEN } });
    document.body.innerHTML = '<h1>Review closed</h1><p>You can close this tab.</p>';
  }
  function render() {
    const el = document.getElementById('list');
    el.innerHTML = ITEMS.map((i) => {
      const figs = [];
      if (i.hasExpected) figs.push('<figure><figcaption>Baseline (expected)</figcaption><img src="' + imgUrl(i.id, 'expected') + '"></figure>');
      if (i.hasActual) figs.push('<figure><figcaption>New (actual)</figcaption><img src="' + imgUrl(i.id, 'actual') + '"></figure>');
      if (i.hasDiff) figs.push('<figure><figcaption>Difference (diff)</figcaption><img src="' + imgUrl(i.id, 'diff') + '"></figure>');
      return '<div class="card">' +
        '<div class="head"><div><strong>' + esc(i.title) + '</strong> <span class="badge">' + esc(i.project) + '</span> <span class="badge ' + esc(i.status) + '">' + esc(i.status) + '</span>' +
        (i.error ? '<div style="color:#fbbf24;font-size:12px;margin-top:4px">' + esc(i.error) + '</div>' : '') +
        '</div><div style="display:flex;gap:8px">' +
        '<button class="accept" data-id="' + esc(i.id) + '" data-action="accept">Accept</button>' +
        '<button class="reject" data-id="' + esc(i.id) + '" data-action="reject">Reject</button>' +
        '</div></div><div class="grid">' + figs.join('') + '</div></div>';
    }).join('');
    el.querySelectorAll('button[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => act(btn.getAttribute('data-id'), btn.getAttribute('data-action')));
    });
  }
  render();
</script>
</body>
</html>`;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c: Buffer) => {
      raw += c.toString();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}') as Record<string, unknown>);
      } catch {
        resolve({});
      }
    });
  });
}

export async function startReviewServer(options: { root: string; jsonFile?: string; timeoutMs?: number }): Promise<ReviewServerHandle | NoReviewHandle> {
  const root = projectRoot(options.root);
  const items = collectScreenshotFailures(root, options.jsonFile);
  if (!items.length) {
    return { started: false, count: 0, message: 'No failed screenshots to review.' };
  }
  const token = randomBytes(24).toString('hex');
  const timeoutMs = options.timeoutMs ?? 15 * 60 * 1000;
  let timer: NodeJS.Timeout | undefined;

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const supplied = reqUrl.searchParams.get('token') ?? (typeof req.headers['x-clickspec-token'] === 'string' ? req.headers['x-clickspec-token'] : undefined);
    if (supplied !== token) {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid or missing review token.' }));
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(renderHtml(token, items));
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/items') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items }));
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/image') {
      const id = reqUrl.searchParams.get('id');
      const kind = reqUrl.searchParams.get('kind');
      const item = items.find((i) => i.id === id);
      const file = kind === 'expected' ? item?.expectedPath : kind === 'actual' ? item?.actualPath : kind === 'diff' ? item?.diffPath : undefined;
      if (!file || !existsSync(file)) {
        res.writeHead(404);
        res.end('Image not found');
        return;
      }
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(readFileSync(file));
      return;
    }

    if (req.method === 'POST' && (reqUrl.pathname === '/api/accept' || reqUrl.pathname === '/api/reject')) {
      const body = await readJsonBody(req);
      const item = items.find((i) => i.id === body.id);
      if (!item) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Screenshot item not found.' }));
        return;
      }
      if (reqUrl.pathname === '/api/reject') {
        item.status = 'rejected';
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: item.id, status: item.status }));
        return;
      }
      if (!item.expectedPath || !item.actualPath || !existsSync(item.actualPath)) {
        item.status = 'error';
        item.error = 'Missing baseline or actual image path.';
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: item.id, status: item.status, error: item.error }));
        return;
      }
      try {
        const safeExpected = insideRoot(root, item.expectedPath);
        const safeActual = insideRoot(root, item.actualPath);
        copyFileSync(safeActual, safeExpected);
        item.status = 'accepted';
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: item.id, status: item.status, updated: safeExpected }));
      } catch (e) {
        item.status = 'error';
        item.error = `Could not update baseline: ${(e as Error).message}`;
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: item.id, status: item.status, error: item.error }));
      }
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/close') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ closed: true }));
      setImmediate(() => {
        if (timer) clearTimeout(timer);
        server.close();
      });
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  timer = setTimeout(() => {
    server.close();
  }, timeoutMs);
  timer.unref?.();

  return {
    started: true,
    url: `http://127.0.0.1:${addr.port}/?token=${token}`,
    token,
    count: items.length,
    items,
    close: () =>
      new Promise<void>((resolve) => {
        if (timer) clearTimeout(timer);
        server.close(() => resolve());
      })
  };
}
