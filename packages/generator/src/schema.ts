import { z } from 'zod';

export const CURRENT_VERSION = 1 as const;

export const locatorKindSchema = z.enum(['testid', 'role', 'label', 'text', 'placeholder', 'css', 'position']);
export type LocatorKind = z.infer<typeof locatorKindSchema>;

export const candidateSchema = z.object({
  kind: locatorKindSchema,
  value: z.string(),
  name: z.string().optional(),
  exact: z.boolean().optional()
});
export type Candidate = z.infer<typeof candidateSchema>;

export const targetSchema = z.object({
  candidates: z.array(candidateSchema).min(1),
  tag: z.string().optional(),
  inputType: z.string().optional(),
  autocomplete: z.string().optional(),
  inShadow: z.enum(['none', 'open', 'closed']).optional(),
  masked: z.boolean().optional()
});
export type Target = z.infer<typeof targetSchema>;

export const stepTypeSchema = z.enum([
  'navigate',
  'click',
  'dblclick',
  'fill',
  'select',
  'check',
  'uncheck',
  'press',
  'hover',
  'drag',
  'upload',
  'newPage',
  'assertUrl',
  'scroll'
]);
export type StepType = z.infer<typeof stepTypeSchema>;

export const stepSchema = z.object({
  id: z.string().min(1),
  t: z.number().nonnegative(),
  type: stepTypeSchema,
  pageId: z.string().default('p1'),
  url: z.string().optional(),
  framePath: z.array(z.string()).optional(),
  target: targetSchema.optional(),
  dropTarget: targetSchema.optional(),
  value: z.string().optional(),
  values: z.array(z.string()).optional(),
  secretEnv: z.string().optional(),
  key: z.string().optional(),
  files: z.array(z.string()).optional(),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
  scroll: z.object({ x: z.number(), y: z.number() }).optional(),
  checkpoint: z.boolean().optional(),
  confidence: z.enum(['high', 'low']).optional(),
  note: z.string().optional()
});
export type Step = z.infer<typeof stepSchema>;

export const harHeaderSchema = z.object({ name: z.string(), value: z.string() });

export const harEntrySchema = z.object({
  startedDateTime: z.string(),
  time: z.number().default(0),
  request: z.object({
    method: z.string(),
    url: z.string(),
    httpVersion: z.string().default('HTTP/1.1'),
    headers: z.array(harHeaderSchema).default([]),
    queryString: z.array(harHeaderSchema).default([]),
    cookies: z.array(z.unknown()).default([]),
    headersSize: z.number().default(-1),
    bodySize: z.number().default(-1),
    postData: z.object({ mimeType: z.string(), text: z.string() }).optional()
  }),
  response: z.object({
    status: z.number(),
    statusText: z.string().default(''),
    httpVersion: z.string().default('HTTP/1.1'),
    headers: z.array(harHeaderSchema).default([]),
    cookies: z.array(z.unknown()).default([]),
    content: z.object({
      size: z.number().default(0),
      mimeType: z.string().default('application/octet-stream'),
      text: z.string().optional(),
      encoding: z.string().optional()
    }),
    redirectURL: z.string().default(''),
    headersSize: z.number().default(-1),
    bodySize: z.number().default(-1)
  }),
  cache: z.object({}).passthrough().default({}),
  timings: z.object({}).passthrough().default({ send: 0, wait: 0, receive: 0 }),
  _resourceType: z.string().optional()
});
export type HarEntry = z.infer<typeof harEntrySchema>;

export const harSchema = z.object({
  log: z.object({
    version: z.string().default('1.2'),
    creator: z.object({ name: z.string(), version: z.string() }).default({ name: 'clickspec', version: '0.1.0' }),
    entries: z.array(harEntrySchema).default([])
  })
});
export type Har = z.infer<typeof harSchema>;

export const metaSchema = z.object({
  name: z.string().min(1),
  startUrl: z.string(),
  recordedAt: z.number(),
  viewport: z.object({ width: z.number(), height: z.number() }).default({ width: 1280, height: 720 }),
  locale: z.string().default('en-US'),
  timezone: z.string().default('UTC'),
  userAgent: z.string().optional(),
  seed: z.number().int().default(1),
  maskRegions: z.array(z.string()).default([]),
  setup: z.boolean().optional(),
  warnings: z.array(z.string()).default([])
});
export type Meta = z.infer<typeof metaSchema>;

export const websocketMessageSchema = z.object({
  t: z.number().nonnegative(),
  direction: z.enum(['sent', 'received']),
  data: z.string(),
  binary: z.boolean().optional()
});
export type WebSocketMessage = z.infer<typeof websocketMessageSchema>;

export const websocketRecordingSchema = z.object({
  url: z.string(),
  messages: z.array(websocketMessageSchema)
});
export type WebSocketRecording = z.infer<typeof websocketRecordingSchema>;

export const bundleJsonSchema = z.object({
  version: z.literal(CURRENT_VERSION),
  meta: metaSchema,
  steps: z.array(stepSchema),
  websockets: z.array(websocketRecordingSchema).optional()
});
export type BundleJson = z.infer<typeof bundleJsonSchema>;

export interface Screenshot {
  stepId: string;
  name: string;
  png: Uint8Array;
}

export interface Bundle extends BundleJson {
  har: Har;
  screenshots: Screenshot[];
}
