// Service worker: holds the recording, follows navigations and new tabs, and exports the bundle zip.
import { harEntrySchema, harSchema, writeBundle, type Bundle, type HarEntry, type Screenshot, type Step } from 'clickspec-generator/browser';

interface State {
  recording: boolean;
  name: string;
  startedAt: number;
  startUrl: string;
  tabs: Record<string, string>;
  nextPage: number;
  steps: Step[];
  entries: HarEntry[];
  maskRegions: string[];
  maskSelectors: string[];
  warnings: string[];
  screenshots: { stepId: string; name: string; dataUrl: string }[];
  viewport: { width: number; height: number };
  locale: string;
  timezone: string;
  userAgent: string;
  lastUrl: Record<string, string>;
}

const empty = (): State => ({
  recording: false,
  name: 'recording',
  startedAt: 0,
  startUrl: '',
  tabs: {},
  nextPage: 2,
  steps: [],
  entries: [],
  maskRegions: [],
  maskSelectors: [],
  warnings: [],
  screenshots: [],
  viewport: { width: 1280, height: 720 },
  locale: 'en-US',
  timezone: 'UTC',
  userAgent: '',
  lastUrl: {}
});

let state: State = empty();
const ready = chrome.storage.local.get('clickspec').then((v) => {
  if (v.clickspec) state = v.clickspec as State;
});
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function save() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void chrome.storage.local.set({ clickspec: state }), 50);
}

let stepCounter = 0;
const skipCommit = new Set<number>();
function addStep(partial: Omit<Step, 'id' | 't'>): Step {
  stepCounter = Math.max(stepCounter, state.steps.length);
  stepCounter += 1;
  const step = { ...partial, id: `s${stepCounter}`, t: Date.now() - state.startedAt } as Step;
  state.steps.push(step);
  save();
  return step;
}

async function broadcast() {
  for (const tabId of Object.keys(state.tabs)) {
    try {
      await chrome.tabs.sendMessage(Number(tabId), { type: 'state', recording: state.recording, maskSelectors: state.maskSelectors });
    } catch {
      // the tab may be loading; it asks for the state when its script starts
    }
  }
}

async function registerScripts() {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: ['clickspec-page', 'clickspec-content'] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
  await chrome.scripting.registerContentScripts([
    { id: 'clickspec-page', js: ['page.js'], matches: ['<all_urls>'], allFrames: true, runAt: 'document_start', world: 'MAIN', persistAcrossSessions: false },
    { id: 'clickspec-content', js: ['content.js'], matches: ['<all_urls>'], allFrames: true, runAt: 'document_start', persistAcrossSessions: false }
  ]);
}

async function unregisterScripts() {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: ['clickspec-page', 'clickspec-content'] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
}

async function capture(stepId: string, name: string, tabId?: number) {
  try {
    const tab = tabId !== undefined ? await chrome.tabs.get(tabId) : undefined;
    const dataUrl = await chrome.tabs.captureVisibleTab(tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT, { format: 'png' });
    state.screenshots.push({ stepId, name, dataUrl });
    save();
  } catch (e) {
    state.warnings.push(`Screenshot skipped: ${(e as Error).message}`);
  }
}

export async function start(options: { tabId?: number; name?: string } = {}) {
  await ready;
  const tab = options.tabId !== undefined ? await chrome.tabs.get(options.tabId) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab?.id || !tab.url) throw new Error('No tab to record');
  state = empty();
  stepCounter = 0;
  state.recording = true;
  state.name = options.name ?? 'recording';
  state.startedAt = Date.now();
  state.startUrl = tab.url;
  state.tabs[String(tab.id)] = 'p1';
  state.lastUrl.p1 = tab.url;
  const [info] = await chrome.scripting
    .executeScript({
      target: { tabId: tab.id },
      func: () => ({
        width: window.innerWidth,
        height: window.innerHeight,
        locale: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        userAgent: navigator.userAgent
      })
    })
    .catch(() => [undefined]);
  const r = info?.result as { width: number; height: number; locale: string; timezone: string; userAgent: string } | undefined;
  if (r) {
    state.viewport = { width: r.width, height: r.height };
    state.locale = r.locale;
    state.timezone = r.timezone;
    state.userAgent = r.userAgent;
  }
  addStep({ type: 'navigate', pageId: 'p1', url: tab.url });
  await registerScripts();
  save();
  // Reload once so the page's first requests are recorded too.
  skipCommit.add(tab.id);
  const tabId = tab.id;
  await new Promise<void>((resolve) => {
    const done = (id: number, change: { status?: string }) => {
      if (id === tabId && change.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(done);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(done);
    void chrome.tabs.reload(tabId);
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(done);
      resolve();
    }, 15000);
  });
  await broadcast();
  return { ok: true, startUrl: tab.url };
}

export async function stop() {
  await ready;
  if (!state.recording) return { ok: false, steps: state.steps.length };
  const last = state.steps[state.steps.length - 1];
  const p1Tab = Number(Object.keys(state.tabs).find((k) => state.tabs[k] === (last?.pageId ?? 'p1')) ?? NaN);
  if (last) {
    last.checkpoint = true;
    await capture(last.id, 'end', Number.isNaN(p1Tab) ? undefined : p1Tab);
  }
  state.recording = false;
  await unregisterScripts();
  save();
  await broadcast();
  return { ok: true, steps: state.steps.length };
}

export async function checkpoint() {
  await ready;
  const last = state.steps[state.steps.length - 1];
  if (!last) return { ok: false };
  last.checkpoint = true;
  const tabId = Number(Object.keys(state.tabs).find((k) => state.tabs[k] === last.pageId));
  await capture(last.id, 'check', Number.isNaN(tabId) ? undefined : tabId);
  save();
  return { ok: true, stepId: last.id };
}

function dataUrlBytes(dataUrl: string): Uint8Array {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function buildBundle(): Bundle {
  const screenshots: Screenshot[] = state.screenshots.map((s) => ({ stepId: s.stepId, name: s.name, png: dataUrlBytes(s.dataUrl) }));
  return {
    version: 1,
    meta: {
      name: state.name,
      startUrl: state.startUrl,
      recordedAt: state.startedAt,
      viewport: state.viewport,
      locale: state.locale,
      timezone: state.timezone,
      userAgent: state.userAgent,
      seed: (state.startedAt % 2147483647) || 1,
      maskRegions: state.maskRegions,
      warnings: [...new Set(state.warnings)]
    },
    steps: state.steps,
    har: harSchema.parse({ log: { entries: state.entries } }),
    screenshots
  };
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function exportBase64(): Promise<string> {
  await ready;
  return toBase64(writeBundle(buildBundle()));
}

export async function download() {
  const b64 = await exportBase64();
  const safe = state.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'recording';
  await chrome.downloads.download({ url: `data:application/zip;base64,${b64}`, filename: `clickspec/${safe}.clickspec.zip`, saveAs: false });
  return { ok: true };
}

export async function pick(mode: 'mask' | 'secret') {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) await chrome.tabs.sendMessage(tab.id, { type: 'pick', mode });
  return { ok: true };
}

export async function status() {
  await ready;
  return {
    recording: state.recording,
    name: state.name,
    steps: state.steps.length,
    requests: state.entries.length,
    maskRegions: state.maskRegions,
    maskSelectors: state.maskSelectors,
    warnings: state.warnings,
    stepTypes: state.steps.map((s) => s.type)
  };
}

type Msg =
  | { type: 'hello'; top: boolean }
  | { type: 'step'; step: Omit<Step, 'id' | 't' | 'pageId'> }
  | { type: 'dblclick'; step: Omit<Step, 'id' | 't' | 'pageId'> }
  | { type: 'net'; entry: unknown }
  | { type: 'warning'; text: string }
  | { type: 'picked'; mode: 'mask' | 'secret'; selector: string }
  | { type: 'popup'; action: 'start' | 'stop' | 'checkpoint' | 'export' | 'status' | 'pick-mask' | 'pick-secret'; name?: string; tabId?: number };

chrome.runtime.onMessage.addListener((msg: Msg, sender, reply) => {
  void (async () => {
    await ready;
    const tabId = sender.tab?.id;
    const pageId = tabId !== undefined ? state.tabs[String(tabId)] : undefined;
    switch (msg.type) {
      case 'hello':
        reply({ recording: state.recording && !!pageId, maskSelectors: state.maskSelectors });
        return;
      case 'step':
        if (state.recording && pageId) addStep({ ...msg.step, pageId } as Omit<Step, 'id' | 't'>);
        reply({ ok: true });
        return;
      case 'dblclick': {
        if (state.recording && pageId) {
          const now = Date.now() - state.startedAt;
          for (let i = 0; i < 2; i++) {
            const last = state.steps[state.steps.length - 1];
            if (last && last.type === 'click' && last.pageId === pageId && now - last.t < 1000) state.steps.pop();
          }
          addStep({ ...msg.step, pageId } as Omit<Step, 'id' | 't'>);
        }
        reply({ ok: true });
        return;
      }
      case 'net': {
        if (state.recording && pageId) {
          const parsed = harEntrySchema.safeParse(msg.entry);
          if (parsed.success) {
            state.entries.push(parsed.data);
            save();
          }
        }
        reply({ ok: true });
        return;
      }
      case 'warning':
        state.warnings.push(msg.text);
        save();
        reply({ ok: true });
        return;
      case 'picked':
        if (msg.mode === 'mask') state.maskRegions.push(msg.selector);
        else state.maskSelectors.push(msg.selector);
        save();
        await broadcast();
        reply({ ok: true });
        return;
      case 'popup': {
        const actions = {
          start: () => start({ ...(msg.tabId !== undefined ? { tabId: msg.tabId } : {}), ...(msg.name ? { name: msg.name } : {}) }),
          stop,
          checkpoint,
          export: download,
          status,
          'pick-mask': () => pick('mask'),
          'pick-secret': () => pick('secret')
        } as const;
        try {
          reply(await actions[msg.action]());
        } catch (e) {
          reply({ ok: false, error: (e as Error).message });
        }
        return;
      }
    }
  })();
  return true;
});

chrome.webNavigation.onCommitted.addListener((d) => {
  void (async () => {
    await ready;
    if (!state.recording || d.frameId !== 0) return;
    const pageId = state.tabs[String(d.tabId)];
    if (!pageId) return;
    if (skipCommit.delete(d.tabId)) return;
    const lastUrl = state.lastUrl[pageId];
    state.lastUrl[pageId] = d.url;
    const last = state.steps[state.steps.length - 1];
    if (last?.type === 'newPage' && last.pageId === pageId) {
      last.url = d.url;
      save();
      return;
    }
    if (d.url === lastUrl && d.transitionType !== 'reload') return;
    const typed = ['typed', 'auto_bookmark', 'generated', 'keyword', 'start_page'].includes(d.transitionType);
    if (typed || d.transitionType === 'reload') addStep({ type: 'navigate', pageId, url: d.url });
    else addStep({ type: 'assertUrl', pageId, url: d.url });
  })();
});

chrome.webNavigation.onHistoryStateUpdated.addListener((d) => {
  void (async () => {
    await ready;
    if (!state.recording || d.frameId !== 0) return;
    const pageId = state.tabs[String(d.tabId)];
    if (!pageId || state.lastUrl[pageId] === d.url) return;
    state.lastUrl[pageId] = d.url;
    addStep({ type: 'assertUrl', pageId, url: d.url });
  })();
});

chrome.tabs.onCreated.addListener((tab) => {
  void (async () => {
    await ready;
    if (!state.recording || tab.id === undefined || tab.openerTabId === undefined) return;
    if (!state.tabs[String(tab.openerTabId)]) return;
    const pageId = `p${state.nextPage++}`;
    state.tabs[String(tab.id)] = pageId;
    addStep({ type: 'newPage', pageId, url: tab.pendingUrl ?? tab.url ?? '' });
    if (tab.pendingUrl ?? tab.url) state.lastUrl[pageId] = tab.pendingUrl ?? tab.url ?? '';
  })();
});

const api = { start, stop, checkpoint, exportBase64, download, status, pick, buildBundle };
(globalThis as unknown as { clickspec: typeof api }).clickspec = api;
