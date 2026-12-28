import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { generateTest, readBundle } from '../src/index.js';

const shared = {
  schemaVersion: 1,
  meta: { id: 'r1', kind: 'report', createdAt: '2026-12-24T00:00:00.000Z', startedAt: 1766534400000, endedAt: 1766534410000, generator: { name: 'reportthebug', version: '0.1.0' }, title: 'Save fails' },
  environment: {
    url: 'http://localhost:4173/',
    userAgent: 'Chrome',
    browser: { name: 'Chrome', version: '120' },
    os: { name: 'Linux', version: '' },
    screen: { width: 1920, height: 1080, pixelRatio: 1 },
    viewport: { width: 1280, height: 720 },
    language: 'en-GB',
    timezone: 'Asia/Dhaka'
  },
  steps: [
    { id: 'a', t: 1766534400100, type: 'navigate', url: 'http://localhost:4173/' },
    { id: 'b', t: 1766534401000, type: 'input', url: 'http://localhost:4173/', value: 'Bu', target: { tag: 'input', locators: [{ kind: 'placeholder', value: 'What needs doing?', matches: 1 }] } },
    { id: 'c', t: 1766534401200, type: 'input', url: 'http://localhost:4173/', value: 'Buy milk', target: { tag: 'input', locators: [{ kind: 'placeholder', value: 'What needs doing?', matches: 1 }] } },
    { id: 'd', t: 1766534401500, type: 'keydown', key: 'Enter', url: 'http://localhost:4173/', target: { tag: 'input', locators: [{ kind: 'placeholder', value: 'What needs doing?', matches: 1 }] } },
    { id: 'e', t: 1766534402000, type: 'input', url: 'http://localhost:4173/', value: '[masked]', masked: true, target: { tag: 'input', locators: [{ kind: 'label', value: 'Password', matches: 1 }] } },
    { id: 'f', t: 1766534403000, type: 'click', url: 'http://localhost:4173/', target: { tag: 'button', locators: [{ kind: 'text', value: 'Delete', matches: 3 }, { kind: 'testid', value: 'delete-1', matches: 1 }, { kind: 'css', value: 'li:nth-of-type(1) > button' }] } }
  ],
  network: [
    { id: 'n1', t: 1766534401600, type: 'fetch', method: 'POST', url: 'http://localhost:4173/api/todos', status: 201, requestHeaders: { 'content-type': 'application/json' }, responseHeaders: { 'content-type': 'application/json' }, requestBody: { kind: 'json', text: '{"title":"Buy milk"}' }, responseBody: { kind: 'json', text: '{"id":2}' } },
    { id: 'n2', t: 1766534401700, type: 'resource', method: 'GET', url: 'http://localhost:4173/logo.png', status: 200 }
  ],
  redaction: { maskInputs: true, maskAllText: false }
};

describe('shared capture bundles', () => {
  it('turns a bug report bundle into a recording that generates a regression test', () => {
    const b = readBundle(zipSync({ 'bundle.json': strToU8(JSON.stringify(shared)) }));
    expect(b.meta.name).toBe('Save fails');
    expect(b.meta.timezone).toBe('Asia/Dhaka');
    expect(b.steps.map((s) => s.type)).toEqual(['navigate', 'fill', 'press', 'fill', 'click']);
    expect(b.steps[1]?.value).toBe('Buy milk');
    expect(b.steps[3]?.value).toBeUndefined();
    expect(b.steps[4]?.target?.candidates[0]).toEqual({ kind: 'testid', value: 'delete-1' });
    expect(b.har.log.entries).toHaveLength(1);
    const code = generateTest(b, { name: 'save fails' }).code;
    expect(code).toContain("secret('TEST_PASSWORD')");
    expect(code).toContain("page.getByTestId('delete-1')");
    expect(code).toContain('cs.locate(');
  });
});
