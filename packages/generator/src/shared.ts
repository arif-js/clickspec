// Adapter between the shared capture bundle (used by bug reports and other capture tools)
// and clickspec's recording bundle. A bug report can be turned into a regression test with it.
import { MASKED_VALUE, parseBundle, type Bundle as SharedBundle, type NetworkEntry, type Step as SharedStep } from 'reportthebug-bundle-schema';
import { harSchema, type Bundle, type Candidate, type HarEntry, type Screenshot, type Step, type Target } from './schema.js';

export { MASKED_VALUE };

export function isSharedBundleJson(raw: unknown): boolean {
  return !!raw && typeof raw === 'object' && 'schemaVersion' in raw;
}

function headerArray(h: Record<string, string>): { name: string; value: string }[] {
  return Object.entries(h).map(([name, value]) => ({ name, value }));
}

/** Turn one shared network record into a HAR entry. Only fetch and XHR calls are replayed. */
export function harEntryFromShared(n: NetworkEntry): HarEntry | undefined {
  if (n.type !== 'fetch' && n.type !== 'xhr') return undefined;
  if (n.status === undefined) return undefined;
  const reqText = n.requestBody && n.requestBody.kind !== 'omitted' ? n.requestBody.text : undefined;
  const resText = n.responseBody && n.responseBody.kind !== 'omitted' ? n.responseBody.text : undefined;
  const reqMime = n.requestBody?.mimeType ?? n.requestHeaders['content-type'] ?? 'application/json';
  const resMime = n.responseBody?.mimeType ?? n.responseHeaders['content-type'] ?? 'application/octet-stream';
  let query: { name: string; value: string }[] = [];
  try {
    query = [...new URL(n.url).searchParams.entries()].map(([name, value]) => ({ name, value }));
  } catch {
    query = [];
  }
  return harSchema.parse({
    log: {
      entries: [
        {
          startedDateTime: new Date(n.t).toISOString(),
          time: n.durationMs ?? 0,
          request: {
            method: n.method.toUpperCase(),
            url: n.url,
            headers: headerArray(n.requestHeaders),
            queryString: query,
            ...(reqText !== undefined ? { postData: { mimeType: reqMime, text: reqText } } : {})
          },
          response: {
            status: n.status,
            statusText: n.statusText ?? '',
            headers: headerArray(n.responseHeaders),
            content: { size: resText?.length ?? 0, mimeType: resMime, ...(resText !== undefined ? { text: resText } : {}) }
          },
          _resourceType: n.type
        }
      ]
    }
  }).log.entries[0];
}

function target(t: SharedStep['target'], masked: boolean): Target | undefined {
  if (!t || !t.locators.length) return undefined;
  const ranked = [...t.locators].sort((a, b) => (a.matches === 1 ? 0 : 1) - (b.matches === 1 ? 0 : 1));
  const candidates: Candidate[] = ranked
    .filter((l) => l.matches === undefined || l.matches === 1 || l.kind === 'css')
    .map((l) => ({ kind: l.kind, value: l.value, ...(l.name ? { name: l.name } : {}) }));
  if (!candidates.length) return undefined;
  return { candidates, tag: t.tag, ...(masked ? { masked: true } : {}) };
}

function keyOf(t: Target | undefined): string {
  return JSON.stringify(t?.candidates ?? []);
}

/** Convert a shared capture bundle (a bug report or a recording) into a clickspec bundle. */
export function fromSharedBundle(input: unknown, files: Record<string, Uint8Array> = {}): Bundle {
  const shared: SharedBundle = parseBundle(input);
  const steps: Step[] = [];
  const warnings: string[] = [];
  let n = 0;
  const push = (s: Omit<Step, 'id' | 'pageId'>) => {
    n += 1;
    steps.push({ ...s, id: `s${n}`, pageId: 'p1' } as Step);
  };
  const start = shared.meta.startedAt;
  for (const s of shared.steps) {
    const t = Math.max(0, s.t - start);
    const masked = s.masked === true || s.value === MASKED_VALUE;
    const tg = target(s.target, masked);
    switch (s.type) {
      case 'navigate':
      case 'reload':
        if (steps.length === 0 || s.type === 'reload') push({ t, type: 'navigate', url: s.url });
        else push({ t, type: 'assertUrl', url: s.url });
        break;
      case 'click':
      case 'dblclick':
        if (tg) push({ t, type: s.type, target: tg });
        break;
      case 'input':
      case 'change': {
        if (!tg) break;
        const last = steps[steps.length - 1];
        if (last && last.type === 'fill' && keyOf(last.target) === keyOf(tg)) {
          steps.pop();
          n -= 1;
        }
        push({ t, type: 'fill', target: tg, ...(masked || s.value === undefined ? {} : { value: s.value }) });
        break;
      }
      case 'select':
        if (tg) push({ t, type: 'select', target: tg, ...(s.value !== undefined && !masked ? { values: [s.value] } : {}) });
        break;
      case 'check':
        if (tg) push({ t, type: s.value === 'false' ? 'uncheck' : 'check', target: tg });
        break;
      case 'keydown':
        if (s.key === 'Enter' || s.key === 'Escape') push({ t, type: 'press', key: s.key, ...(tg ? { target: tg } : {}) });
        break;
      case 'scroll':
      case 'submit':
        break;
    }
  }
  if (!steps.length || steps[0]?.type !== 'navigate') {
    n += 1;
    steps.unshift({ id: `s${n}`, t: 0, type: 'navigate', pageId: 'p1', url: shared.environment.url });
  }
  if (steps.some((s) => s.type === 'fill' && s.value === undefined && !s.target?.masked)) {
    warnings.push('Some typed values were masked when captured; the test reads them from environment variables.');
  }
  for (const s of steps) if (s.type === 'fill' && s.value === undefined && s.target) s.target.masked = true;
  const last = steps[steps.length - 1];
  if (last) last.checkpoint = true;
  const entries = shared.network.map(harEntryFromShared).filter((e): e is HarEntry => !!e);
  const screenshots: Screenshot[] = [];
  for (const shot of shared.screenshots) {
    let png: Uint8Array | undefined;
    if (shot.file && files[shot.file]) png = files[shot.file];
    else if (shot.dataUrl?.startsWith('data:image/png;base64,')) png = Uint8Array.from(atob(shot.dataUrl.slice(22)), (c) => c.charCodeAt(0));
    if (png) screenshots.push({ stepId: last?.id ?? 's1', name: shot.id.replace(/[^a-zA-Z0-9-]/g, '-'), png });
  }
  for (const nc of shared.meta.notCaptured) warnings.push(`Not captured: ${nc.what} (${nc.detail})`);
  return {
    version: 1,
    meta: {
      name: shared.meta.title ?? (shared.meta.kind === 'report' ? 'bug report' : 'recording'),
      startUrl: steps[0]?.url ?? shared.environment.url,
      recordedAt: Math.round(start),
      viewport: shared.environment.viewport,
      locale: shared.environment.language ?? 'en-US',
      timezone: shared.environment.timezone ?? 'UTC',
      userAgent: shared.environment.userAgent,
      seed: 1,
      maskRegions: [],
      warnings: [`Made from a shared capture bundle (${shared.meta.kind}) by ${shared.meta.generator.name}.`, ...warnings]
    },
    steps,
    har: harSchema.parse({ log: { entries } }),
    screenshots
  };
}
