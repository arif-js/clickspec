/** The helper file written next to generated tests. It belongs to the user's repo, so tests keep working without clickspec. */
export const SUPPORT_FILE_NAME = 'clickspec.support.ts';

export const SUPPORT_SOURCE = `// Written by clickspec. Safe to edit: generated tests only need the exports below.
import { test, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface HarEntry {
  request: { method: string; url: string; postData?: { mimeType: string; text: string } };
  response: {
    status: number;
    headers: { name: string; value: string }[];
    content: { mimeType?: string; text?: string; encoding?: string };
  };
}

export interface ReplayOptions {
  har: string;
  recordedAt: number;
  seed: number;
  ignoreFields?: string[];
  passthrough?: string[];
  allowLive?: boolean;
}

const DEFAULT_PASSTHROUGH = ['/_next/', '_rsc=', '/@vite/', '/@fs/', '/__vite', 'hot-update', '/sockjs-node', 'favicon.ico'];
const SKIPPED_RESPONSE_HEADERS = ['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie'];

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return '{' + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function dropFields(value: unknown, fields: Set<string>): unknown {
  if (Array.isArray(value)) return value.map((v) => dropFields(v, fields));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (!fields.has(k)) out[k] = dropFields(v, fields);
    return out;
  }
  return value;
}

export function normalizeBody(text: string | null | undefined, mimeType: string, ignore: Set<string>): string {
  if (!text) return '';
  if (mimeType.includes('json') || /^[\\[{]/.test(text.trim())) {
    try {
      return stableStringify(dropFields(JSON.parse(text), ignore));
    } catch {
      return text;
    }
  }
  if (mimeType.includes('x-www-form-urlencoded')) {
    const params = new URLSearchParams(text);
    const kept = [...params.entries()].filter(([k]) => !ignore.has(k)).sort(([a], [b]) => a.localeCompare(b));
    return new URLSearchParams(kept).toString();
  }
  return text;
}

/** Fields whose recorded value was masked match any value. */
const MASKED = new Set(['***', '[masked]']);

function maskedKeys(text: string | undefined, into: Set<string>): void {
  if (!text) return;
  try {
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
          if (typeof x === 'string' && MASKED.has(x)) into.add(k);
          else walk(x);
        }
      }
    };
    walk(JSON.parse(text));
  } catch {
    for (const [k, v] of new URLSearchParams(text)) if (MASKED.has(v)) into.add(k);
  }
}

export function normalizeUrl(raw: string, ignore: Set<string>): string {
  const u = new URL(raw);
  const params = [...u.searchParams.entries()].filter(([k]) => !ignore.has(k)).sort(([a], [b]) => a.localeCompare(b));
  const qs = new URLSearchParams(params).toString();
  return u.pathname + (qs ? '?' + qs : '');
}

export interface Replay {
  unmatched: string[];
  check(): void;
}

export async function setupReplay(context: BrowserContext, options: ReplayOptions): Promise<Replay> {
  const ignore = new Set(options.ignoreFields ?? []);
  const passthrough = [...DEFAULT_PASSTHROUGH, ...(options.passthrough ?? [])];
  const har = JSON.parse(readFileSync(options.har, 'utf8')) as { log: { entries: HarEntry[] } };
  interface Candidate {
    entry: HarEntry;
    url: string;
    body: string;
    ignore: Set<string>;
    used: boolean;
  }
  const byPath = new Map<string, Candidate[]>();
  const keyOf = (method: string, url: string) => method.toUpperCase() + ' ' + new URL(url).pathname;
  for (const e of har.log.entries) {
    const masked = new Set(ignore);
    maskedKeys(e.request.postData?.text, masked);
    for (const [k, v] of new URL(e.request.url).searchParams) if (MASKED.has(v)) masked.add(k);
    const key = keyOf(e.request.method, e.request.url);
    const list = byPath.get(key) ?? [];
    list.push({
      entry: e,
      url: normalizeUrl(e.request.url, masked),
      body: normalizeBody(e.request.postData?.text, e.request.postData?.mimeType ?? '', masked),
      ignore: masked,
      used: false
    });
    byPath.set(key, list);
  }
  const find = (method: string, url: string, body: string | null, mime: string): HarEntry | undefined => {
    const list = byPath.get(keyOf(method, url));
    if (!list) return undefined;
    const matches = list.filter((c) => c.url === normalizeUrl(url, c.ignore) && c.body === normalizeBody(body, mime, c.ignore));
    if (!matches.length) return undefined;
    const next = matches.find((c) => !c.used) ?? matches[matches.length - 1]!;
    next.used = true;
    return next.entry;
  };
  const replay: Replay = {
    unmatched: [],
    check() {
      if (replay.unmatched.length) {
        const list = replay.unmatched.join(', ');
        replay.unmatched = [];
        throw new Error('Request not in the recording: ' + list + '. Record the flow again, add the field to ignoreFields, or set CLICKSPEC_LIVE=1 to let it reach the live server.');
      }
    }
  };

  await context.clock.setFixedTime(new Date(options.recordedAt));
  await context.addInitScript((seed: number) => {
    let s = seed >>> 0;
    Math.random = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }, options.seed);

  await context.route('**/*', async (route: Route) => {
    const request = route.request();
    const type = request.resourceType();
    if (type !== 'fetch' && type !== 'xhr') return route.fallback();
    const url = request.url();
    if (!/^https?:/.test(url) || passthrough.some((p) => url.includes(p))) return route.fallback();
    const normalizedUrl = normalizeUrl(url, ignore);
    const entry = find(request.method(), url, request.postData(), request.headers()['content-type'] ?? '');
    if (!entry) {
      replay.unmatched.push(request.method() + ' ' + normalizedUrl);
      if (options.allowLive) return route.fallback();
      return route.fulfill({ status: 599, contentType: 'text/plain', body: 'clickspec: request not in the recording' });
    }
    const headers: Record<string, string> = {};
    for (const h of entry.response.headers) if (!SKIPPED_RESPONSE_HEADERS.includes(h.name.toLowerCase())) headers[h.name] = h.value;
    const text = entry.response.content.text ?? '';
    const body = entry.response.content.encoding === 'base64' ? Buffer.from(text, 'base64') : text;
    return route.fulfill({ status: entry.response.status, headers, body });
  });
  return replay;
}

/** Run one recorded step as a named test step, and name any request that was not in the recording. */
export async function step(replay: Replay, title: string, body: () => Promise<void>): Promise<void> {
  await test.step(title, async () => {
    try {
      await body();
    } catch (error) {
      if (replay.unmatched.length) {
        test.info().annotations.push({ type: 'clickspec-unmatched', description: replay.unmatched.join(', ') });
        replay.check();
      }
      throw error;
    }
    replay.check();
  });
}

export function secret(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error('Set the environment variable ' + name + ' before running this test. clickspec never saves secret field values.');
  }
  return value;
}

export interface HealNote {
  test: string;
  step: string;
  file: string;
  line: number;
  from: string;
  to: string;
  matched: number;
  role?: string;
  at: string;
}

export interface LocateOptions {
  labels?: string[];
  role?: string;
  line?: number;
}

function healsFilePath(): string {
  if (process.env.CLICKSPEC_HEALS_FILE) return process.env.CLICKSPEC_HEALS_FILE;
  const out = process.env.CLICKSPEC_OUTPUT_DIR ?? path.join(process.cwd(), 'test-results', 'clickspec');
  return path.join(out, 'heals.json');
}

function appendHeal(note: HealNote): void {
  const file = healsFilePath();
  mkdirSync(path.dirname(file), { recursive: true });
  let list: HealNote[] = [];
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(parsed)) list = parsed as HealNote[];
    } catch {
      list = [];
    }
  }
  list.push(note);
  writeFileSync(file, JSON.stringify(list, null, 2) + '\\n');
}

async function elementRole(loc: Locator): Promise<string | undefined> {
  try {
    return await loc.evaluate((el) => {
      const explicit = el.getAttribute('role');
      if (explicit) return explicit.toLowerCase();
      const tag = el.tagName.toLowerCase();
      if (tag === 'button' || tag === 'summary') return 'button';
      if (tag === 'a' && el.hasAttribute('href')) return 'link';
      if (tag === 'select') return 'combobox';
      if (tag === 'textarea') return 'textbox';
      if (/^h[1-6]$/.test(tag)) return 'heading';
      if (tag === 'img') return 'img';
      if (tag === 'ul' || tag === 'ol') return 'list';
      if (tag === 'li') return 'listitem';
      if (tag === 'nav') return 'navigation';
      if (tag === 'main') return 'main';
      if (tag === 'form') return 'form';
      if (tag === 'dialog') return 'dialog';
      if (tag === 'table') return 'table';
      if (tag === 'tr') return 'row';
      if (tag === 'td') return 'cell';
      if (tag === 'th') return 'columnheader';
      if (tag === 'input') {
        const t = (el.getAttribute('type') ?? 'text').toLowerCase();
        if (t === 'checkbox') return 'checkbox';
        if (t === 'radio') return 'radio';
        if (t === 'button' || t === 'submit' || t === 'reset') return 'button';
        return 'textbox';
      }
      return undefined;
    });
  } catch {
    return undefined;
  }
}

/** Pick the primary locator, or safely heal to a unique visible fallback with the same ARIA role. */
export async function locate(page: Page, stepId: string, candidates: Locator[], options: LocateOptions = {}): Promise<Locator> {
  if (!candidates.length) throw new Error('Step ' + stepId + ' has no locator candidates.');
  const labels = options.labels ?? candidates.map((_, i) => 'candidate[' + i + ']');
  const primary = candidates[0]!;
  const noHeal = process.env.CLICKSPEC_NO_HEAL === '1';

  // Single candidate with healing allowed: return primary directly so Playwright's built-in auto-wait runs natively.
  if (candidates.length === 1 && !noHeal) return primary;

  if ((await primary.count()) >= 1) return primary;

  // Wait briefly for async SPA renders before concluding the primary locator is missing.
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    if ((await primary.count()) >= 1) return primary;
    let fallbackPresent = false;
    for (let i = 1; i < candidates.length; i++) {
      if ((await candidates[i]!.count()) >= 1) {
        fallbackPresent = true;
        break;
      }
    }
    if (fallbackPresent) {
      await page.waitForTimeout(50);
      if ((await primary.count()) >= 1) return primary;
      break;
    }
    await page.waitForTimeout(80);
  }

  const primaryCount = await primary.count();
  if (primaryCount >= 1) return primary;

  const summary: string[] = [labels[0] + ': ' + primaryCount];
  if (noHeal) {
    for (let i = 1; i < candidates.length; i++) {
      summary.push((labels[i] ?? 'candidate[' + i + ']') + ': ' + (await candidates[i]!.count()));
    }
    throw new Error('Step ' + stepId + ' primary locator matched 0 elements and self-healing is disabled (CLICKSPEC_NO_HEAL=1). Candidates: ' + summary.join(', '));
  }

  const validMatches: { index: number; loc: Locator; label: string; count: number; role?: string }[] = [];
  for (let i = 1; i < candidates.length; i++) {
    const loc = candidates[i]!;
    const label = labels[i] ?? 'candidate[' + i + ']';
    const count = await loc.count();
    summary.push(label + ': ' + count);
    if (count !== 1) continue;
    const visible = await loc.isVisible().catch(() => false);
    if (!visible) continue;
    const actualRole = await elementRole(loc);
    if (options.role && actualRole !== options.role.toLowerCase()) {
      summary[summary.length - 1] = label + ': 1 (role mismatch: expected ' + options.role + ', got ' + (actualRole ?? 'none') + ')';
      continue;
    }
    validMatches.push({ index: i, loc, label, count, ...(actualRole ? { role: actualRole } : {}) });
  }

  if (validMatches.length === 0) {
    throw new Error('Step ' + stepId + ' could not find a unique element to heal. Candidates: ' + summary.join(', '));
  }

  // If multiple fallbacks match uniquely, confirm they point to the exact same DOM element.
  const chosen = validMatches[0]!;
  if (validMatches.length > 1) {
    const chosenHandle = await chosen.loc.elementHandle();
    for (let i = 1; i < validMatches.length; i++) {
      const otherHandle = await validMatches[i]!.loc.elementHandle();
      const same = chosenHandle && otherHandle ? await chosenHandle.evaluate((a, b) => a === b, otherHandle) : false;
      await otherHandle?.dispose();
      if (!same) {
        await chosenHandle?.dispose();
        throw new Error('Step ' + stepId + ' fallbacks matched different elements. Candidates: ' + summary.join(', '));
      }
    }
    await chosenHandle?.dispose();
  }

  const info = test.info();
  const note: HealNote = {
    test: info.title,
    step: stepId,
    file: info.file,
    line: options.line ?? 0,
    from: labels[0] ?? 'candidate[0]',
    to: chosen.label,
    matched: chosen.count,
    ...(options.role ? { role: options.role } : {}),
    at: new Date().toISOString()
  };
  info.annotations.push({ type: 'clickspec-heal', description: JSON.stringify(note) });
  appendHeal(note);
  return chosen.loc;
}

export interface WebSocketMessage {
  t: number;
  direction: 'sent' | 'received';
  data: string;
  binary?: boolean;
}

export interface WebSocketRecording {
  url: string;
  messages: WebSocketMessage[];
}

/** Replay recorded WebSocket traffic locally without reaching a live server. */
export async function replayWebSockets(page: Page, recordings: WebSocketRecording[]): Promise<void> {
  const queues = new Map<string, WebSocketRecording[]>();
  for (const r of recordings) {
    const key = r.url;
    const list = queues.get(key) ?? [];
    list.push(r);
    queues.set(key, list);
  }
  for (const [url, list] of queues) {
    let connIdx = 0;
    await page.routeWebSocket(url, (ws) => {
      const rec = list[connIdx] ?? list[list.length - 1]!;
      connIdx += 1;
      let i = 0;
      const flushReceived = () => {
        while (i < rec.messages.length && rec.messages[i]!.direction === 'received') {
          const msg = rec.messages[i]!;
          i += 1;
          ws.send(msg.binary ? Buffer.from(msg.data, 'base64') : msg.data);
        }
      };
      flushReceived();
      ws.onMessage((incoming) => {
        const expected = rec.messages[i];
        const actual = typeof incoming === 'string' ? incoming : incoming.toString('base64');
        if (!expected || expected.direction !== 'sent' || expected.data !== actual) {
          throw new Error(
            'WebSocket message not in recording for ' +
              url +
              '. Expected: ' +
              (expected ? expected.data : 'end of stream') +
              ', received: ' +
              actual
          );
        }
        i += 1;
        flushReceived();
      });
    });
  }
}

export const cs = { locate, replayWebSockets };
`;
