import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(here, 'public');
const port = Number(process.env.PORT ?? 4300);
const users = { [process.env.SAMPLE_USER ?? 'tester@example.com']: process.env.SAMPLE_PASSWORD ?? 'correct horse' };
let applications = 500;
let helpful = 10;

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let data = '';
  for await (const chunk of req) data += chunk;
  return data ? JSON.parse(data) : {};
}

const pages = { '/': 'apply.html', '/apply': 'apply.html', '/login': 'login.html', '/account': 'account.html', '/newsletter': 'newsletter.html', '/help': 'help.html' };

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (url.pathname === '/api/login' && req.method === 'POST') {
    const body = await readBody(req);
    if (users[body.email] && users[body.email] === body.password) return json(res, 200, { token: `tok-${Date.now()}`, name: 'Test User' });
    return json(res, 401, { error: 'bad credentials' });
  }
  if (url.pathname === '/api/me') {
    if (!/^Bearer tok-/.test(req.headers.authorization ?? '')) return json(res, 401, { error: 'signed out' });
    return json(res, 200, { name: 'Test User', lastSeen: new Date().toISOString() });
  }
  if (url.pathname === '/api/apply' && req.method === 'POST') {
    await readBody(req);
    applications += 1;
    return json(res, 200, { number: applications });
  }
  if (url.pathname === '/api/newsletter' && req.method === 'POST') {
    const body = await readBody(req);
    return json(res, 200, { message: `Subscribed ${String(body.email).replace(/@.*/, '@...')}` });
  }
  if (url.pathname === '/api/helpful' && req.method === 'POST') {
    helpful += 1;
    return json(res, 200, { count: helpful });
  }
  const page = pages[url.pathname];
  const file = page ? path.join(pub, page) : path.join(pub, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
  if (existsSync(file) && file.startsWith(pub)) {
    const type = file.endsWith('.css') ? 'text/css' : 'text/html';
    res.writeHead(200, { 'content-type': type });
    return res.end(readFileSync(file));
  }
  res.writeHead(404);
  res.end('not found');
}).listen(port, '127.0.0.1', () => console.log(`forms sample on http://127.0.0.1:${port}`));
