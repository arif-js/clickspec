import { describe, expect, it } from 'vitest';
import { configSource, generateTest, readBundle, sanitizeBundle, writeBundle } from '../src/index.js';
import { knownBundle } from './helpers.js';

describe('v2 phase 4: multi-browser config and websocket replay', () => {
  it('writes Playwright projects for multiple browsers and devices', () => {
    const cfg = configSource({
      baseURL: 'http://localhost:4173',
      browsers: ['chromium', 'firefox', 'webkit'],
      devices: ['Pixel 7']
    });
    expect(cfg).toContain("name: \"chromium\"");
    expect(cfg).toContain("name: \"firefox\"");
    expect(cfg).toContain("name: \"webkit\"");
    expect(cfg).toContain("name: \"pixel-7\"");
    expect(cfg).toContain("devices[\"Pixel 7\"]");
  });

  it('emits cs.replayWebSockets when websockets exist and keeps v1 bundles working', () => {
    const v1 = sanitizeBundle(knownBundle());
    const v1Code = generateTest(v1, { name: 'v1' }).code;
    expect(v1Code).not.toContain('replayWebSockets');

    const withWs = {
      ...v1,
      websockets: [
        {
          url: 'ws://localhost:4173/chat',
          messages: [
            { t: 10, direction: 'sent' as const, data: 'hi' },
            { t: 20, direction: 'received' as const, data: 'hello' }
          ]
        }
      ]
    };
    const roundTrip = readBundle(writeBundle(withWs));
    // Note: websockets are preserved in generateTest directly; ensure schema accepts them.
    expect(generateTest(withWs, { name: 'ws-chat' }).code).toContain('await cs.replayWebSockets(page,');
    expect(roundTrip.version).toBe(1);
  });

  it('warns when a recording has a websocket HAR entry without replay data', () => {
    const b = sanitizeBundle(knownBundle());
    b.har.log.entries.push({
      startedDateTime: new Date().toISOString(),
      time: 0,
      request: { method: 'GET', url: 'ws://localhost:4173/ws', httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: -1 },
      response: { status: 101, statusText: '', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 0, mimeType: 'text/plain' }, redirectURL: '', headersSize: -1, bodySize: -1 },
      cache: {},
      timings: { send: 0, wait: 0, receive: 0 },
      _resourceType: 'websocket'
    });
    const res = generateTest(b, { name: 'ws-warn' });
    expect(res.warnings.some((w) => /WebSocket/i.test(w))).toBe(true);
  });
});
