import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { generateTest, hashZip, readBugReport, REPORT_EMBED_ID, sanitizeBundle, SUPPORT_FILE_NAME, validateNotes, writeBundle, writeProject } from '../src/index.js';
import { knownBundle } from './helpers.js';

function makeReportHtml(bundle: unknown): string {
  const gz = gzipSync(new TextEncoder().encode(JSON.stringify(bundle)));
  const b64 = Buffer.from(gz).toString('base64');
  return `<!doctype html><html><body><script id="${REPORT_EMBED_ID}" type="application/x-reportthebug+gzip">${b64}</script></body></html>`;
}

describe('v2 phase 3: annotations', () => {
  it('applies valid step titles and textVisible checks, rejects invalid checks, and warns on stale hash', () => {
    const b = sanitizeBundle(knownBundle());
    const zip = writeBundle(b);
    const hash = hashZip(zip);

    const valid = validateNotes(
      {
        version: 1,
        zipHash: hash,
        steps: [{ step: 's2', title: 'Enter the todo text', checks: [{ kind: 'textVisible', value: 'Buy milk' }] }]
      },
      b,
      hash
    );
    expect(valid.valid).toBe(true);
    expect(valid.stale).toBe(false);
    const gen = generateTest(b, { name: 'annotated', notes: valid.appliedNotes });
    expect(gen.code).toContain('Enter the todo text');
    expect(gen.code).toContain("await expect(page.getByText('Buy milk')).toBeVisible();");

    const invalid = validateNotes(
      {
        version: 1,
        zipHash: hash,
        steps: [{ step: 's2', checks: [{ kind: 'textVisible', value: 'TEXT_THAT_NEVER_EXISTED_XYZ' }] }]
      },
      b,
      hash
    );
    expect(invalid.valid).toBe(false);
    expect(invalid.errors[0]).toMatch(/not found in the recording/);

    const stale = validateNotes(
      { version: 1, zipHash: 'deadbeef', steps: [{ step: 's2', title: 'Old title' }] },
      b,
      hash
    );
    expect(stale.stale).toBe(true);
    expect(stale.warnings[0]).toMatch(/stale/i);
    expect(stale.appliedNotes).toBeUndefined();
  });
});

describe('v2 phase 3: report to test', () => {
  const baseReport = {
    schemaVersion: 1,
    meta: { id: 'bug-1', kind: 'report', createdAt: '2026-12-28T00:00:00.000Z', startedAt: 1766534400000, endedAt: 1766534410000, generator: { name: 'reportthebug', version: '0.2.0' }, title: 'Cart checkout 500' },
    environment: {
      url: 'http://prod.example.com/cart',
      userAgent: 'Chrome',
      browser: { name: 'Chrome', version: '130' },
      os: { name: 'Linux', version: '' },
      screen: { width: 1920, height: 1080, pixelRatio: 1 },
      viewport: { width: 1280, height: 720 },
      language: 'en-US',
      timezone: 'UTC'
    },
    steps: [
      { id: 'st1', t: 1766534400100, type: 'navigate', url: 'http://prod.example.com/cart' },
      { id: 'st2', t: 1766534401000, type: 'click', url: 'http://prod.example.com/cart', target: { tag: 'button', locators: [{ kind: 'testid', value: 'checkout-btn', matches: 1 }] } }
    ],
    console: [
      { id: 'c1', t: 1766534401200, level: 'error', source: 'error', message: 'Uncaught TypeError: cannot read total' },
      { id: 'c2', t: 1766534401250, level: 'error', source: 'console', message: 'Extension noise', stack: 'at chrome-extension://abcdef/inject.js:1:1' }
    ],
    network: [
      { id: 'n1', t: 1766534401100, type: 'fetch', method: 'POST', url: 'http://prod.example.com/api/checkout', status: 500, requestHeaders: {}, responseHeaders: {} }
    ],
    redaction: { maskInputs: true, maskAllText: false }
  };

  it('reads HTML report, filters extension errors, warns on origin change, and generates bug assertions', () => {
    const html = makeReportHtml(baseReport);
    const loaded = readBugReport(html, 'http://localhost:4173');
    expect(loaded.format).toBe('html');
    expect(loaded.evidence.consoleErrors).toHaveLength(1);
    expect(loaded.evidence.consoleErrors[0]?.message).toContain('cannot read total');
    expect(loaded.evidence.failedRequests).toHaveLength(1);
    expect(loaded.evidence.originChanged).toBe(true);
    expect(loaded.evidence.unsupportedFacts.some((f) => f.includes('browser-extension'))).toBe(true);

    const gen = generateTest(loaded.bundle, { name: 'cart-checkout', bugEvidence: loaded.evidence, finalScreenshot: false });
    expect(gen.code).toContain('capturedErrors');
    expect(gen.code).toContain('cannot read total');
    expect(gen.code).toContain('/api/checkout');
  });

  it('rejects a report with no usable steps and no bug evidence (including scroll-only reports)', () => {
    const empty = {
      ...baseReport,
      steps: [],
      console: [],
      network: []
    };
    expect(() => readBugReport(empty)).toThrow(/no usable steps and no bug evidence/i);

    const scrollOnly = {
      ...baseReport,
      steps: [{ id: 'sc1', t: 1766534400100, type: 'scroll', url: 'http://prod.example.com/cart' }],
      console: [],
      network: []
    };
    expect(() => readBugReport(scrollOnly)).toThrow(/no usable steps and no bug evidence/i);
  });

  it('automatically upgrades an unmodified v1 clickspec.support.ts so cs.locate exists', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'clickspec-upgrade-support-'));
    const outDir = path.join(root, 'tests', 'clickspec');
    mkdirSync(outDir, { recursive: true });
    const supportFile = path.join(outDir, SUPPORT_FILE_NAME);
    writeFileSync(supportFile, '// Written by clickspec. Safe to edit: generated tests only need the exports below.\nexport function setupReplay() {}\n');
    writeProject(sanitizeBundle(knownBundle()), { root, name: 'upgraded' });
    const updated = readFileSync(supportFile, 'utf8');
    expect(updated).toContain('export const cs = { locate, replayWebSockets }');
  });
});
