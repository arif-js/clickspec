import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { readBundle, type Bundle } from '../../packages/generator/dist/index.js';
import { launchRecorder, saveBundle, startSample, type SampleName } from './helpers.js';

test.describe.configure({ mode: 'serial' });

interface Api {
  clickspec: {
    start(o: { tabId?: number; name?: string }): Promise<unknown>;
    stop(): Promise<unknown>;
    exportBase64(): Promise<string>;
    status(): Promise<{ steps: number; stepTypes: string[] }>;
  };
}

async function record(name: string, sample: SampleName, path: string, flow: (page: Page) => Promise<void>): Promise<Bundle> {
  const app = await startSample(sample);
  const { context, worker } = await launchRecorder();
  try {
    const page = await context.newPage();
    await page.goto(app.url + path);
    await page.waitForLoadState('networkidle');
    const tabUrl = page.url();
    await worker.evaluate(
      async ({ url, flowName }) => {
        const [tab] = await chrome.tabs.query({ url });
        await (globalThis as unknown as Api).clickspec.start({ tabId: tab!.id!, name: flowName });
      },
      { url: tabUrl, flowName: name }
    );
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(300);
    await flow(page);
    await page.waitForTimeout(800);
    await worker.evaluate(() => (globalThis as unknown as Api).clickspec.stop());
    const b64 = await worker.evaluate(() => (globalThis as unknown as Api).clickspec.exportBase64());
    const file = saveBundle(name, b64);
    return readBundle(new Uint8Array(readFileSync(file)));
  } finally {
    await context.close();
    await app.stop();
  }
}

function types(b: Bundle): string[] {
  return b.steps.map((s) => s.type);
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(150);
}

test('9a. records a 10 step flow in the React todo app', async () => {
  const b = await record('todo', 'todo', '/', async (page) => {
    const input = page.getByPlaceholder('What needs doing?');
    await input.click();
    await input.pressSequentially('Buy milk', { delay: 20 });
    await input.press('Enter');
    await settle(page);
    await input.pressSequentially('Walk the dog', { delay: 20 });
    await input.press('Enter');
    await settle(page);
    await page.getByLabel('Done: Buy milk').check();
    await settle(page);
    await page.getByLabel('Show').selectOption('done');
    await page.getByRole('link', { name: 'Settings' }).click();
    await settle(page);
    await page.getByRole('button', { name: 'Save settings' }).click();
    await settle(page);
  });
  expect(types(b)).toEqual(['navigate', 'fill', 'press', 'fill', 'press', 'check', 'select', 'click', 'assertUrl', 'click']);
  expect(b.steps[1]?.value).toBe('Buy milk');
  expect(b.steps[3]?.value).toBe('Walk the dog');
  expect(b.steps[6]?.values).toEqual(['done']);
  expect(b.steps[8]?.url).toMatch(/\/settings$/);
  expect(b.har.log.entries.some((e) => e.request.method === 'POST' && e.request.url.endsWith('/api/todos'))).toBe(true);
  expect(b.har.log.entries.some((e) => e.request.url.endsWith('/api/settings'))).toBe(true);
  expect(b.screenshots.length).toBeGreaterThan(0);
});

test('9b. records a 10 step flow in the Next.js shop', async () => {
  const b = await record('shop', 'shop', '/', async (page) => {
    await page.getByRole('button', { name: 'Add Mug to cart' }).click();
    await page.getByRole('button', { name: 'Add Tee to cart' }).click();
    await page.getByRole('link', { name: 'Cart' }).click();
    await settle(page);
    await page.getByLabel('Quantity for Mug').fill('3');
    await page.getByLabel('Quantity for Mug').blur();
    await page.getByRole('button', { name: 'Checkout' }).click();
    await page.waitForURL(/\/thanks/);
    await settle(page);
    await page.getByRole('link', { name: 'Continue shopping' }).click();
    await page.waitForURL((u) => u.pathname === '/');
    await settle(page);
  });
  expect(types(b)).toEqual(['navigate', 'click', 'click', 'click', 'assertUrl', 'fill', 'click', 'assertUrl', 'click', 'assertUrl']);
  expect(b.har.log.entries.some((e) => e.request.url.includes('_rsc='))).toBe(false);
  expect(b.har.log.entries.some((e) => e.request.url.endsWith('/api/orders'))).toBe(true);
});

test('9c. records a 10 step flow in the forms app with an iframe, a new tab and an upload', async () => {
  const b = await record('apply', 'forms', '/apply', async (page) => {
    await page.getByLabel('Full name').click();
    await page.getByLabel('Full name').pressSequentially('Ada Lovelace', { delay: 10 });
    await page.getByLabel('Resume').setInputFiles({ name: 'resume.txt', mimeType: 'text/plain', buffer: Buffer.from('cv') });
    await page.getByLabel('I agree to be contacted').check();
    const frame = page.frameLocator('iframe#newsletter');
    await frame.getByLabel('Newsletter email').click();
    await frame.getByLabel('Newsletter email').pressSequentially('ada@example.com', { delay: 10 });
    await frame.getByRole('button', { name: 'Join' }).click();
    await settle(page);
    const popupPromise = page.context().waitForEvent('page');
    await page.getByRole('link', { name: 'Open help' }).click();
    const popup = await popupPromise;
    await popup.waitForLoadState('networkidle');
    await popup.getByRole('button', { name: 'Mark helpful' }).click();
    await settle(popup);
    await page.bringToFront();
    await page.getByRole('button', { name: 'Send application' }).click();
    await settle(page);
  });
  expect(types(b)).toEqual(['navigate', 'fill', 'upload', 'check', 'fill', 'click', 'click', 'newPage', 'click', 'click']);
  expect(b.steps[2]?.files).toEqual(['resume.txt']);
  expect(b.steps[4]?.framePath).toEqual(['iframe#newsletter']);
  expect(b.steps[7]?.pageId).toBe('p2');
  expect(b.steps[8]?.pageId).toBe('p2');
  expect(b.steps[9]?.pageId).toBe('p1');
  expect(b.har.log.entries.some((e) => e.request.url.endsWith('/api/apply') && e.request.postData?.text.includes('requestId'))).toBe(true);
});

test('9d. records a sign in flow with the password masked, and an account flow', async () => {
  const login = await record('login', 'forms', '/login', async (page) => {
    await page.getByLabel('Email').click();
    await page.getByLabel('Email').pressSequentially('tester@example.com', { delay: 10 });
    await page.getByLabel('Password').click();
    await page.getByLabel('Password').pressSequentially('correct horse', { delay: 10 });
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/account/);
    await settle(page);
  });
  expect(types(login)).toEqual(['navigate', 'fill', 'fill', 'click', 'assertUrl']);
  expect(JSON.stringify(login)).not.toContain('correct horse');
  expect(login.steps[2]?.value).toBeUndefined();
  expect(login.steps[2]?.secretEnv).toBe('TEST_PASSWORD');

  const app = await startSample('forms');
  const { context, worker } = await launchRecorder();
  try {
    const page = await context.newPage();
    await page.goto(`${app.url}/login`);
    await page.getByLabel('Email').fill('tester@example.com');
    await page.getByLabel('Password').fill('correct horse');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/account/);
    await settle(page);
    await worker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      await (globalThis as unknown as Api).clickspec.start({ tabId: tab!.id!, name: 'account' });
    }, page.url());
    await settle(page);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await settle(page);
    await worker.evaluate(() => (globalThis as unknown as Api).clickspec.stop());
    const b64 = await worker.evaluate(() => (globalThis as unknown as Api).clickspec.exportBase64());
    const account = readBundle(new Uint8Array(Buffer.from(b64, 'base64')));
    saveBundle('account', b64);
    expect(types(account)).toEqual(['navigate', 'click']);
    expect(account.har.log.entries.filter((e) => e.request.url.endsWith('/api/me')).length).toBe(2);
  } finally {
    await context.close();
    await app.stop();
  }
});

