import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const port = Number(process.env.PORT ?? 4173);
const breakMode = process.env.SAMPLE_BREAK ?? '';
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };

let todos = [];
let nextId = 1;
const reset = () => {
  todos = [{ id: nextId++, title: 'Read the docs', done: false, createdAt: new Date().toISOString() }];
};
reset();

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let data = '';
  for await (const chunk of req) data += chunk;
  return data ? JSON.parse(data) : {};
}

const extra = {
  css: '<style>button { background: #dc2626 !important; }</style>',
  layout: '<style>main { margin-top: 80px !important; }</style>',
  newapi: '<script>window.__SAMPLE_EXTRA_API = true;</script>'
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (url.pathname === '/api/todos' && req.method === 'GET') return json(res, 200, todos);
  if (url.pathname === '/api/todos' && req.method === 'POST') {
    const body = await readBody(req);
    todos.push({ id: nextId++, title: String(body.title), done: false, createdAt: new Date().toISOString() });
    return json(res, 201, todos[todos.length - 1]);
  }
  const m = /^\/api\/todos\/(\d+)$/.exec(url.pathname);
  if (m && req.method === 'PATCH') {
    const body = await readBody(req);
    const t = todos.find((x) => x.id === Number(m[1]));
    if (t) t.done = !!body.done;
    return json(res, 200, t ?? {});
  }
  if (m && req.method === 'DELETE') {
    todos = todos.filter((x) => x.id !== Number(m[1]));
    return json(res, 200, { ok: true });
  }
  if (url.pathname === '/api/settings' && req.method === 'POST') return json(res, 200, { ok: true, savedAt: new Date().toISOString() });
  if (url.pathname === '/api/stats') return json(res, 200, { count: todos.length });
  if (url.pathname === '/api/reset') {
    reset();
    return json(res, 200, { ok: true });
  }
  const file = path.join(dist, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
  if (url.pathname !== '/' && existsSync(file) && !file.endsWith(path.sep)) {
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    return res.end(readFileSync(file));
  }
  const html = readFileSync(path.join(dist, 'index.html'), 'utf8').replace('</head>', `${extra[breakMode] ?? ''}</head>`);
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(html);
}).listen(port, '127.0.0.1', () => console.log(`todo sample on http://127.0.0.1:${port}`));
