// Bundle read and write. This is the adapter to the shared recording bundle format.
// When the shared bundle-schema package is published, this module delegates to it.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { z } from 'zod';
import {
  CURRENT_VERSION,
  bundleJsonSchema,
  harSchema,
  type Bundle,
  type Har,
  type HarEntry,
  type Screenshot,
  type Step
} from './schema.js';
import { sanitizeBundle } from './mask.js';
import { fromSharedBundle, isSharedBundleJson } from './shared.js';

export class BundleError extends Error {}

const v0Schema = z.object({
  format: z.literal('clickspec'),
  name: z.string().optional(),
  startUrl: z.string(),
  recordedAt: z.number(),
  steps: z.array(
    z.object({
      action: z.string(),
      selector: z.string().optional(),
      testId: z.string().optional(),
      text: z.string().optional(),
      value: z.string().optional(),
      url: z.string().optional(),
      time: z.number().default(0)
    })
  ),
  requests: z
    .array(
      z.object({
        method: z.string(),
        url: z.string(),
        status: z.number(),
        requestBody: z.string().optional(),
        body: z.string().optional(),
        contentType: z.string().optional()
      })
    )
    .default([])
});

const V0_ACTIONS: Record<string, Step['type']> = {
  goto: 'navigate',
  navigate: 'navigate',
  click: 'click',
  type: 'fill',
  fill: 'fill',
  select: 'select',
  check: 'check',
  press: 'press'
};

export function upgradeV0(raw: unknown): { json: z.infer<typeof bundleJsonSchema>; har: Har } {
  const v0 = v0Schema.parse(raw);
  const steps: Step[] = v0.steps.map((s, i) => {
    const type = V0_ACTIONS[s.action];
    if (!type) throw new BundleError(`Version 0 step ${i + 1} has unknown action "${s.action}"`);
    const candidates = [] as { kind: 'testid' | 'text' | 'css'; value: string }[];
    if (s.testId) candidates.push({ kind: 'testid', value: s.testId });
    if (s.text) candidates.push({ kind: 'text', value: s.text });
    if (s.selector) candidates.push({ kind: 'css', value: s.selector });
    const step: Step = { id: `s${i + 1}`, t: s.time, type, pageId: 'p1' };
    if (candidates.length) step.target = { candidates };
    if (type === 'press') step.key = s.value;
    else if (s.value !== undefined) step.value = s.value;
    if (s.url) step.url = s.url;
    return step;
  });
  const entries: HarEntry[] = v0.requests.map((r) => ({
    startedDateTime: new Date(v0.recordedAt).toISOString(),
    time: 0,
    request: {
      method: r.method,
      url: r.url,
      httpVersion: 'HTTP/1.1',
      headers: [],
      queryString: [],
      cookies: [],
      headersSize: -1,
      bodySize: -1,
      ...(r.requestBody !== undefined ? { postData: { mimeType: 'application/json', text: r.requestBody } } : {})
    },
    response: {
      status: r.status,
      statusText: '',
      httpVersion: 'HTTP/1.1',
      headers: [{ name: 'content-type', value: r.contentType ?? 'application/json' }],
      cookies: [],
      content: { size: r.body?.length ?? 0, mimeType: r.contentType ?? 'application/json', text: r.body ?? '' },
      redirectURL: '',
      headersSize: -1,
      bodySize: -1
    },
    cache: {},
    timings: { send: 0, wait: 0, receive: 0 }
  }));
  const json = bundleJsonSchema.parse({
    version: CURRENT_VERSION,
    meta: {
      name: v0.name ?? 'recording',
      startUrl: v0.startUrl,
      recordedAt: v0.recordedAt,
      warnings: ['Upgraded from bundle version 0']
    },
    steps
  });
  return { json, har: harSchema.parse({ log: { entries } }) };
}

export function parseBundleJson(raw: unknown): z.infer<typeof bundleJsonSchema> {
  if (raw && typeof raw === 'object' && 'version' in raw) {
    const version = (raw as { version: unknown }).version;
    if (typeof version === 'number' && version > CURRENT_VERSION) {
      throw new BundleError(
        `This bundle uses format version ${version}, newer than this clickspec (${CURRENT_VERSION}). Update clickspec to read it.`
      );
    }
  }
  const result = bundleJsonSchema.safeParse(raw);
  if (!result.success) {
    throw new BundleError(`The bundle is not valid: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return result.data;
}

export function writeBundle(bundle: Bundle): Uint8Array {
  const clean = sanitizeBundle(bundle);
  const files: Zippable = {
    'bundle.json': strToU8(
      JSON.stringify(
        {
          version: clean.version,
          meta: clean.meta,
          steps: clean.steps,
          ...(clean.websockets?.length ? { websockets: clean.websockets } : {})
        },
        null,
        2
      )
    ),
    'network.har': strToU8(JSON.stringify(clean.har, null, 2))
  };
  const shots: Record<string, Uint8Array> = {};
  for (const s of clean.screenshots) shots[`${s.stepId}__${s.name}.png`] = s.png;
  if (Object.keys(shots).length) files['screenshots'] = shots;
  return zipSync(files, { level: 6 });
}

export function readBundle(data: Uint8Array): Bundle {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data);
  } catch (e) {
    throw new BundleError(`The bundle is not a readable zip file: ${(e as Error).message}`);
  }
  if (files['recording.json'] && !files['bundle.json']) {
    const { json, har } = upgradeV0(JSON.parse(strFromU8(files['recording.json'])));
    return { ...json, har, screenshots: [] };
  }
  const bj = files['bundle.json'];
  if (!bj) throw new BundleError('The bundle has no bundle.json');
  const raw = JSON.parse(strFromU8(bj)) as unknown;
  if (isSharedBundleJson(raw)) {
    try {
      return fromSharedBundle(raw, files);
    } catch (e) {
      throw new BundleError(`The shared capture bundle could not be read: ${(e as Error).message}`);
    }
  }
  const json = parseBundleJson(raw);
  const harRaw = files['network.har'];
  const har = harSchema.parse(harRaw ? JSON.parse(strFromU8(harRaw)) : { log: { entries: [] } });
  const screenshots: Screenshot[] = [];
  for (const [path, bytes] of Object.entries(files)) {
    const m = /^screenshots\/(.+?)__(.+)\.png$/.exec(path);
    if (m && m[1] && m[2]) screenshots.push({ stepId: m[1], name: m[2], png: bytes });
  }
  screenshots.sort((a, b) => (a.stepId + a.name).localeCompare(b.stepId + b.name));
  return { ...json, har, screenshots };
}
