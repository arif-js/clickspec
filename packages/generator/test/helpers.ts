import { harSchema, type Bundle, type HarEntry, type Step } from '../src/index.js';

export function entry(method: string, url: string, status = 200, body = '{}', postData?: string, headers: { name: string; value: string }[] = []): HarEntry {
  return harSchema.parse({
    log: {
      entries: [
        {
          startedDateTime: '2026-12-24T00:00:00.000Z',
          request: { method, url, headers, ...(postData ? { postData: { mimeType: 'application/json', text: postData } } : {}) },
          response: { status, headers: [{ name: 'content-type', value: 'application/json' }], content: { mimeType: 'application/json', text: body } }
        }
      ]
    }
  }).log.entries[0]!;
}

export function knownBundle(): Bundle {
  const steps: Step[] = [
    { id: 's1', t: 0, type: 'navigate', pageId: 'p1', url: 'http://localhost:4173/' },
    { id: 's2', t: 500, type: 'fill', pageId: 'p1', value: 'Buy milk', target: { candidates: [{ kind: 'placeholder', value: 'What needs doing?' }, { kind: 'css', value: 'input.new' }], tag: 'input', inputType: 'text' } },
    { id: 's3', t: 900, type: 'press', pageId: 'p1', key: 'Enter', target: { candidates: [{ kind: 'placeholder', value: 'What needs doing?' }], tag: 'input' } },
    { id: 's4', t: 1500, type: 'click', pageId: 'p1', target: { candidates: [{ kind: 'text', value: 'Buy milk' }, { kind: 'testid', value: 'todo-1' }], tag: 'li' }, checkpoint: true },
    { id: 's5', t: 2000, type: 'click', pageId: 'p1', target: { candidates: [{ kind: 'role', value: 'link', name: 'Settings' }], tag: 'a' } },
    { id: 's6', t: 2100, type: 'assertUrl', pageId: 'p1', url: 'http://localhost:4173/settings' },
    { id: 's7', t: 2500, type: 'fill', pageId: 'p1', value: 'hunter22', target: { candidates: [{ kind: 'label', value: 'Password' }], tag: 'input', inputType: 'password' } },
    { id: 's8', t: 3000, type: 'select', pageId: 'p1', value: 'dark', target: { candidates: [{ kind: 'label', value: 'Theme' }], tag: 'select' } },
    { id: 's9', t: 3500, type: 'check', pageId: 'p1', target: { candidates: [{ kind: 'label', value: 'Email me' }], tag: 'input', inputType: 'checkbox' } },
    { id: 's10', t: 4000, type: 'click', pageId: 'p1', target: { candidates: [{ kind: 'css', value: 'div.save-x1' }], tag: 'div' } }
  ];
  const entries: HarEntry[] = [];
  for (let i = 0; i < 20; i++) entries.push(entry('GET', `http://localhost:4173/api/todos?page=${i}`, 200, JSON.stringify({ page: i, items: [] })));
  return {
    version: 1,
    meta: {
      name: 'Add a todo',
      startUrl: 'http://localhost:4173/',
      recordedAt: 1766534400000,
      viewport: { width: 1280, height: 720 },
      locale: 'en-US',
      timezone: 'UTC',
      seed: 7,
      maskRegions: ['.live-counter'],
      warnings: []
    },
    steps,
    har: { log: { version: '1.2', creator: { name: 'clickspec', version: '0.1.0' }, entries } },
    screenshots: [
      { stepId: 's10', name: 'end', png: new Uint8Array([137, 80, 78, 71, 3]) },
      { stepId: 's4', name: 'checkpoint', png: new Uint8Array([137, 80, 78, 71, 2]) },
      { stepId: 's1', name: 'start', png: new Uint8Array([137, 80, 78, 71, 1]) }
    ].sort((a, b) => (a.stepId + a.name).localeCompare(b.stepId + b.name))
  };
}
