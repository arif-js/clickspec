import type { Bundle, Step, Target } from './schema.js';
import { frameRoot, pickLocatorCandidates, quote } from './locators.js';
import { envNameFor, isSecretTarget } from './mask.js';
import type { NoteCheck, RecordingNotes } from './notes.js';
import type { BugEvidence } from './report.js';

export interface CodegenOptions {
  /** File base name, also used for the HAR fixture and screenshot names. */
  name: string;
  /** Request body or query fields to ignore when matching the recording. */
  ignoreFields?: string[];
  /** Extra URL parts that always reach the live server. */
  passthrough?: string[];
  /** Name of a setup recording whose saved sign in this test reuses. */
  auth?: string;
  /** Add a screenshot check after the last step. Default true. */
  finalScreenshot?: boolean;
  /** Optional validated sidecar notes with step titles and extra expect checks. */
  notes?: RecordingNotes;
  /** Optional bug evidence from a ReportTheBug report to generate regression assertions. */
  bugEvidence?: BugEvidence;
  /** Optional reason to emit test.fixme(true, reason). */
  fixmeReason?: string;
  /** Replay recorded WebSocket messages via cs.replayWebSockets when present. */
  replayWebSockets?: boolean;
}

export interface CodegenResult {
  fileName: string;
  code: string;
  warnings: string[];
  fixtureFiles: string[];
}

export function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'recording'
  );
}

function pageVar(pageId: string): string {
  return pageId === 'p1' ? 'page' : pageId;
}

function relativeUrl(url: string, startUrl: string): string {
  try {
    const u = new URL(url);
    const s = new URL(startUrl);
    if (u.origin === s.origin) return u.pathname + u.search + u.hash || '/';
    return url;
  } catch {
    return url;
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

function urlRegex(url: string, startUrl: string): string {
  let path = url;
  try {
    const u = new URL(url);
    const s = new URL(startUrl);
    path = u.origin === s.origin ? u.pathname + u.search : url;
  } catch {
    // keep as is
  }
  return `/^[^?#]*${escapeRegex(path)}([?#].*)?$/`;
}

function describeTarget(t: Target | undefined): string {
  if (!t) return '';
  const c = t.candidates[0];
  if (!c) return '';
  if (c.kind === 'role') return c.name ? `${c.value} "${c.name}"` : c.value;
  return `"${c.value.length > 40 ? `${c.value.slice(0, 37)}...` : c.value}"`;
}

const IDENTITY = /(e-?mail|user(name)?|login)/i;

export function isIdentityTarget(t: Target | undefined): boolean {
  if (!t) return false;
  if (t.inputType === 'email') return true;
  if (t.autocomplete && /^(username|email)$/.test(t.autocomplete)) return true;
  return t.candidates.some((c) => (c.kind === 'label' || c.kind === 'placeholder' || c.kind === 'testid') && IDENTITY.test(c.value));
}

function stepTitle(index: number, step: Step, startUrl: string): string {
  const n = index + 1;
  const what = describeTarget(step.target);
  const low = step.confidence === 'low' ? ' (low confidence)' : '';
  switch (step.type) {
    case 'navigate':
      return `${n}. Open ${relativeUrl(step.url ?? '/', startUrl)}`;
    case 'click':
      return `${n}. Click ${what}${low}`;
    case 'dblclick':
      return `${n}. Double click ${what}${low}`;
    case 'fill':
      return `${n}. Fill ${what}`;
    case 'select':
      return `${n}. Select in ${what}`;
    case 'check':
      return `${n}. Check ${what}`;
    case 'uncheck':
      return `${n}. Uncheck ${what}`;
    case 'press':
      return `${n}. Press ${step.key ?? 'Enter'}`;
    case 'hover':
      return `${n}. Hover ${what}`;
    case 'drag':
      return `${n}. Drag ${what} to ${describeTarget(step.dropTarget)}`;
    case 'upload':
      return `${n}. Upload to ${what}`;
    case 'newPage':
      return `${n}. Switch to the new tab`;
    case 'assertUrl':
      return `${n}. Check the address is ${relativeUrl(step.url ?? '', startUrl)}`;
    case 'scroll':
      return `${n}. Scroll`;
  }
}

/** Write a Playwright test from a bundle. Pure: no file system access. */
export function generateTest(bundle: Bundle, options: CodegenOptions): CodegenResult {
  const name = slug(options.name);
  const warnings: string[] = [...bundle.meta.warnings];
  const fixtureFiles: string[] = [];
  const { meta } = bundle;
  const steps = bundle.steps;
  const ignore = options.ignoreFields ?? [];
  const isSetup = meta.setup === true;
  const lines: string[] = [];
  const out = (s = '') => lines.push(s);

  out(`import { test, expect } from '@playwright/test';`);
  out(`import path from 'node:path';`);
  out(`import { setupReplay, step, secret, cs } from './clickspec.support';`);
  out();
  const use: string[] = [
    `viewport: { width: ${meta.viewport.width}, height: ${meta.viewport.height} }`,
    `locale: ${quote(meta.locale)}`,
    `timezoneId: ${quote(meta.timezone)}`,
    `serviceWorkers: 'block'`
  ];
  if (options.auth && !isSetup) use.push(`storageState: ${quote(`.clickspec/auth/${slug(options.auth)}.json`)}`);
  out(`test.use({`);
  use.forEach((u, i) => out(`  ${u}${i < use.length - 1 ? ',' : ''}`));
  out(`});`);
  out();
  const notesByStep = new Map<string, { title?: string; checks?: NoteCheck[] }>();
  for (const sn of options.notes?.steps ?? []) {
    notesByStep.set(sn.step, { ...(sn.title ? { title: sn.title } : {}), ...(sn.checks ? { checks: sn.checks } : {}) });
  }
  out(`test(${quote(meta.name)}, async ({ page, context }) => {`);
  if (options.fixmeReason) {
    out(`  test.fixme(true, ${quote(options.fixmeReason)});`);
  }
  const ev = options.bugEvidence;
  if (ev && (ev.consoleErrors.length || ev.failedRequests.length || ev.graphqlErrors.length)) {
    out(`  const capturedErrors: string[] = [];`);
    out(`  page.on('pageerror', (err) => capturedErrors.push(err.message));`);
    out(`  page.on('console', (msg) => { if (msg.type() === 'error') capturedErrors.push(msg.text()); });`);
    if (ev.failedRequests.length || ev.graphqlErrors.length) {
      out(`  const capturedFailedRequests: string[] = [];`);
      out(`  const capturedGraphqlErrors: string[] = [];`);
      out(`  page.on('response', async (res) => {`);
      out(`    if (res.status() >= 400) capturedFailedRequests.push(res.request().method() + ' ' + res.status() + ' ' + res.url());`);
      if (ev.graphqlErrors.length) {
        out(`    if (res.status() === 200 && (res.headers()['content-type'] ?? '').includes('json')) {`);
        out(`      try {`);
        out(`        const body = await res.json() as { errors?: unknown[] };`);
        out(`        if (Array.isArray(body.errors) && body.errors.length > 0) capturedGraphqlErrors.push(res.url());`);
        out(`      } catch {}`);
        out(`    }`);
      }
      out(`  });`);
    }
  }
  out(`  const dir = path.dirname(test.info().file);`);
  out(`  const replay = await setupReplay(context, {`);
  out(`    har: path.join(dir, 'fixtures', ${quote(`${name}.har`)}),`);
  out(`    recordedAt: ${meta.recordedAt},`);
  out(`    seed: ${meta.seed},`);
  out(`    ignoreFields: [${ignore.map(quote).join(', ')}],`);
  out(`    passthrough: [${(options.passthrough ?? []).map(quote).join(', ')}],`);
  out(`    allowLive: process.env.CLICKSPEC_LIVE === '1'`);
  out(`  });`);

  if (bundle.websockets?.length) {
    out(`  await cs.replayWebSockets(page, ${JSON.stringify(bundle.websockets)});`);
  } else if (bundle.har.log.entries.some((e) => e._resourceType === 'websocket')) {
    warnings.push('This recording saw WebSocket traffic, but has no WebSocket replay data yet; sockets will reach the live server.');
  }
  const maskCode = (pv: string) =>
    meta.maskRegions.length ? `, mask: [${meta.maskRegions.map((m) => `${pv}.locator(${quote(m)})`).join(', ')}]` : '';
  let shotCount = 0;
  const screenshot = (pv: string, index: number) => {
    shotCount += 1;
    out(`  await step(replay, ${quote(`${index + 1}. Check the screen`)}, async () => {`);
    out(`    await ${pv}.waitForLoadState('networkidle');`);
    out(`    await expect(${pv}).toHaveScreenshot(${quote(`${name}-${shotCount}.png`)}, { animations: 'disabled', caret: 'hide'${maskCode(pv)} });`);
    out(`  });`);
  };

  // Which step opens each new page, so we can wait for the popup before the click.
  const opener = new Map<number, string>();
  steps.forEach((s, i) => {
    if (s.type === 'newPage') {
      for (let j = i - 1; j >= 0; j--) {
        const prev = steps[j];
        if (prev && prev.pageId !== s.pageId && (prev.type === 'click' || prev.type === 'press' || prev.type === 'dblclick')) {
          opener.set(j, s.pageId);
          break;
        }
      }
    }
  });

  let firstNavigationDone = false;
  steps.forEach((s, i) => {
    const pv = pageVar(s.pageId);
    const stepNote = notesByStep.get(s.id);
    const title = stepNote?.title ?? stepTitle(i, s, meta.startUrl);
    const popupFor = opener.get(i);
    if (popupFor) out(`  const ${popupFor}Promise = context.waitForEvent('page');`);
    if (s.type === 'newPage') {
      out(`  const ${pv} = await ${pv}Promise;`);
      out(`  await step(replay, ${quote(title)}, async () => {`);
      out(`    await ${pv}.waitForLoadState();`);
      out(`  });`);
      return;
    }
    const root = frameRoot(s.framePath, pv);
    let loc = '';
    if (s.target) {
      const picked = pickLocatorCandidates(s.target, root, 3);
      const opts: string[] = [];
      if (picked.codes.length > 1) opts.push(`labels: [${picked.codes.map(quote).join(', ')}]`);
      if (picked.role) opts.push(`role: ${quote(picked.role)}`);
      const optStr = opts.length ? `, { ${opts.join(', ')} }` : '';
      loc = `(await cs.locate(${pv}, ${quote(s.id)}, [${picked.codes.join(', ')}]${optStr}))`;
      if (picked.warning) warnings.push(`Step ${i + 1}: ${picked.warning}`);
    }
    if (s.framePath?.length && s.framePath.some((f) => /stripe|paypal|braintree|adyen|checkout\.com|payment/i.test(f))) {
      warnings.push(`Step ${i + 1}: skipped, it is inside a payment frame.`);
      return;
    }
    const body: string[] = [];
    switch (s.type) {
      case 'navigate':
        body.push(`await ${pv}.goto(${quote(relativeUrl(s.url ?? meta.startUrl, meta.startUrl))});`);
        firstNavigationDone = true;
        break;
      case 'click':
      case 'dblclick': {
        const method = s.type === 'click' ? 'click' : 'dblclick';
        if (s.position && (s.confidence === 'low' || s.target?.tag === 'canvas')) {
          body.push(`await ${loc}.${method}({ position: { x: ${Math.round(s.position.x)}, y: ${Math.round(s.position.y)} } });`);
          if (s.confidence === 'low') warnings.push(`Step ${i + 1}: a canvas click saved as a position; screenshots do the checking.`);
        } else body.push(`await ${loc}.${method}();`);
        break;
      }
      case 'fill': {
        let valueCode: string;
        if (s.secretEnv || isSecretTarget(s.target)) valueCode = `secret(${quote(s.secretEnv ?? envNameFor(s.target))})`;
        else if (isSetup && isIdentityTarget(s.target)) valueCode = `secret('TEST_USERNAME')`;
        else valueCode = quote(s.value ?? '');
        body.push(`await ${loc}.fill(${valueCode});`);
        break;
      }
      case 'select':
        body.push(`await ${loc}.selectOption([${(s.values ?? (s.value !== undefined ? [s.value] : [])).map(quote).join(', ')}]);`);
        break;
      case 'check':
        body.push(`await ${loc}.check();`);
        break;
      case 'uncheck':
        body.push(`await ${loc}.uncheck();`);
        break;
      case 'press':
        body.push(loc ? `await ${loc}.press(${quote(s.key ?? 'Enter')});` : `await ${pv}.keyboard.press(${quote(s.key ?? 'Enter')});`);
        break;
      case 'hover':
        body.push(`await ${loc}.hover();`);
        break;
      case 'drag': {
        if (!s.dropTarget) throw new Error(`Step ${i + 1} is a drag with no drop target`);
        const dst = pickLocatorCandidates(s.dropTarget, root, 3);
        const dstOpts: string[] = [];
        if (dst.codes.length > 1) dstOpts.push(`labels: [${dst.codes.map(quote).join(', ')}]`);
        if (dst.role) dstOpts.push(`role: ${quote(dst.role)}`);
        const dstOptStr = dstOpts.length ? `, { ${dstOpts.join(', ')} }` : '';
        const dstCode = `(await cs.locate(${pv}, ${quote(`${s.id}-drop`)}, [${dst.codes.join(', ')}]${dstOptStr}))`;
        if (dst.warning) warnings.push(`Step ${i + 1}: ${dst.warning}`);
        body.push(`await ${loc}.dragTo(${dstCode});`);
        break;
      }
      case 'upload': {
        const files = (s.files?.length ? s.files : ['upload.txt']).map((f) => f.replace(/[\\/]/g, '_'));
        fixtureFiles.push(...files);
        body.push(`await ${loc}.setInputFiles([${files.map((f) => `path.join(dir, 'fixtures', 'files', ${quote(f)})`).join(', ')}]);`);
        warnings.push(`Step ${i + 1}: put a real file for ${files.join(', ')} in fixtures/files; a placeholder was written.`);
        break;
      }
      case 'assertUrl':
        body.push(`await expect(${pv}).toHaveURL(${urlRegex(s.url ?? '', meta.startUrl)});`);
        break;
      case 'scroll':
        body.push(`await ${pv}.evaluate(([x, y]) => window.scrollTo(x, y), [${s.scroll?.x ?? 0}, ${s.scroll?.y ?? 0}]);`);
        break;
    }
    if (!firstNavigationDone && i === 0 && s.type !== 'navigate') {
      out(`  await ${pv}.goto(${quote(relativeUrl(meta.startUrl, meta.startUrl))});`);
      firstNavigationDone = true;
    }
    out(`  await step(replay, ${quote(title)}, async () => {`);
    for (const b of body) out(`    ${b}`);
    for (const chk of stepNote?.checks ?? []) {
      if (chk.kind === 'textVisible') out(`    await expect(${pv}.getByText(${quote(chk.value)})).toBeVisible();`);
      else if (chk.kind === 'urlMatches') out(`    await expect(${pv}).toHaveURL(new RegExp(${quote(chk.value)}));`);
      else if (chk.kind === 'fieldValue') out(`    await expect(${pv}.locator(${quote(chk.selector)})).toHaveValue(${quote(chk.value)});`);
      else if (chk.kind === 'count') out(`    await expect(${pv}.locator(${quote(chk.selector)})).toHaveCount(${chk.count});`);
    }
    out(`  });`);
    if (s.checkpoint) screenshot(pv, i);
  });
  if (steps.length === 0) out(`  await page.goto(${quote(relativeUrl(meta.startUrl, meta.startUrl))});`);
  const last = steps[steps.length - 1];
  if ((options.finalScreenshot ?? true) && !isSetup && !last?.checkpoint) screenshot(pageVar(last && last.type !== 'newPage' ? last.pageId : last?.pageId ?? 'p1'), steps.length);
  if (ev && (ev.consoleErrors.length || ev.failedRequests.length || ev.graphqlErrors.length)) {
    out(`  await step(replay, 'Check bug does not reproduce', async () => {`);
    out(`    await page.waitForLoadState('networkidle');`);
    for (const ce of ev.consoleErrors) {
      out(`    expect(capturedErrors.filter((e) => !e.includes('chrome-extension://') && e.includes(${quote(ce.message.slice(0, 120))}))).toEqual([]);`);
    }
    for (const fr of ev.failedRequests) {
      let pathPart = fr.url;
      try {
        pathPart = new URL(fr.url).pathname;
      } catch {
        // keep as is
      }
      out(`    expect(capturedFailedRequests.filter((r) => r.includes(${quote(pathPart)}))).toEqual([]);`);
    }
    for (const gq of ev.graphqlErrors) {
      out(`    expect(capturedGraphqlErrors).toEqual([]);`);
      void gq;
    }
    out(`  });`);
  }
  if (isSetup) {
    out(`  await page.context().storageState({ path: ${quote(`.clickspec/auth/${name}.json`)} });`);
  }
  out(`});`);
  out();
  if (steps.length > 200) warnings.push(`This recording has ${steps.length} steps. Split it into smaller flows so failures are easier to read.`);
  return { fileName: `${name}${isSetup ? '.setup' : '.spec'}.ts`, code: lines.join('\n'), warnings: [...new Set(warnings)], fixtureFiles };
}
