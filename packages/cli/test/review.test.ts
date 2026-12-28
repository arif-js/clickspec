import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { startReviewServer } from '../src/review.js';

describe('v2 phase 5: screenshot review server', () => {
  it('starts no server when there are no failed screenshots', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'clickspec-review-empty-'));
    const jsonFile = path.join(root, 'last-run.json');
    writeFileSync(jsonFile, JSON.stringify({ suites: [] }));
    const res = await startReviewServer({ root, jsonFile });
    expect(res.started).toBe(false);
    expect(res.count).toBe(0);
  });

  it('requires token and updates only the accepted baseline', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'clickspec-review-'));
    const shots = path.join(root, 'shots');
    mkdirSync(shots, { recursive: true });
    const exp1 = path.join(shots, 'a-expected.png');
    const act1 = path.join(shots, 'a-actual.png');
    const exp2 = path.join(shots, 'b-expected.png');
    const act2 = path.join(shots, 'b-actual.png');
    writeFileSync(exp1, 'OLD_A');
    writeFileSync(act1, 'NEW_A');
    writeFileSync(exp2, 'OLD_B');
    writeFileSync(act2, 'NEW_B');

    const jsonFile = path.join(root, 'last-run.json');
    writeFileSync(
      jsonFile,
      JSON.stringify({
        config: { rootDir: root },
        suites: [
          {
            title: 's',
            specs: [
              {
                title: 'Screen A',
                file: 'a.spec.ts',
                tests: [
                  {
                    projectName: 'chromium',
                    results: [
                      {
                        status: 'failed',
                        error: { message: 'toHaveScreenshot failed' },
                        attachments: [
                          { name: 'a-expected.png', contentType: 'image/png', path: exp1 },
                          { name: 'a-actual.png', contentType: 'image/png', path: act1 }
                        ]
                      }
                    ]
                  }
                ]
              },
              {
                title: 'Screen B',
                file: 'b.spec.ts',
                tests: [
                  {
                    projectName: 'chromium',
                    results: [
                      {
                        status: 'failed',
                        error: { message: 'toHaveScreenshot failed' },
                        attachments: [
                          { name: 'b-expected.png', contentType: 'image/png', path: exp2 },
                          { name: 'b-actual.png', contentType: 'image/png', path: act2 }
                        ]
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      })
    );

    const handle = await startReviewServer({ root, jsonFile });
    expect(handle.started).toBe(true);
    if (!handle.started) return;

    try {
      const baseUrl = handle.url.split('/?')[0]!;
      const noToken = await fetch(`${baseUrl}/api/items`);
      expect(noToken.status).toBe(403);

      const withToken = await fetch(`${baseUrl}/api/items?token=${handle.token}`);
      expect(withToken.status).toBe(200);
      const list = (await withToken.json()) as { items: { id: string }[] };
      expect(list.items).toHaveLength(2);

      const accept = await fetch(`${baseUrl}/api/accept?token=${handle.token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-clickspec-token': handle.token },
        body: JSON.stringify({ id: list.items[0]!.id })
      });
      expect(accept.status).toBe(200);

      expect(readFileSync(exp1, 'utf8')).toBe('NEW_A');
      expect(readFileSync(exp2, 'utf8')).toBe('OLD_B');
    } finally {
      await handle.close();
    }
  });

  it('escapes HTML in titles and refuses baseline writes outside the project folder', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'clickspec-review-sec-'));
    const outsideDir = mkdtempSync(path.join(os.tmpdir(), 'clickspec-outside-'));
    const outsideTarget = path.join(outsideDir, 'outside.png');
    writeFileSync(outsideTarget, 'UNTOUCHED');
    const act = path.join(root, 'actual.png');
    writeFileSync(act, 'ATTACK');

    const jsonFile = path.join(root, 'last-run.json');
    writeFileSync(
      jsonFile,
      JSON.stringify({
        config: { rootDir: root },
        suites: [
          {
            title: 's',
            specs: [
              {
                title: '</script><img src=x onerror=alert(1)>',
                file: 'xss.spec.ts',
                tests: [
                  {
                    projectName: 'chromium',
                    results: [
                      {
                        status: 'failed',
                        error: { message: 'toHaveScreenshot failed' },
                        attachments: [
                          { name: 'x-expected.png', contentType: 'image/png', path: outsideTarget },
                          { name: 'x-actual.png', contentType: 'image/png', path: act }
                        ]
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      })
    );

    const handle = await startReviewServer({ root, jsonFile });
    expect(handle.started).toBe(true);
    if (!handle.started) return;

    try {
      const baseUrl = handle.url.split('/?')[0]!;
      const htmlRes = await fetch(handle.url);
      const html = await htmlRes.text();
      expect(html).not.toContain('</script><img');
      expect(html).toContain('\\u003c/script>');

      const accept = await fetch(`${baseUrl}/api/accept?token=${handle.token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-clickspec-token': handle.token },
        body: JSON.stringify({ id: 'shot-1' })
      });
      expect(accept.status).toBe(500);
      expect(readFileSync(outsideTarget, 'utf8')).toBe('UNTOUCHED');
    } finally {
      await handle.close();
    }
  });
});
