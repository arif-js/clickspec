// Isolated world content script: turns user actions into steps and forwards network records from the page script.
import { listenBridge } from 'reportthebug-capture-core';
import { harEntryFromShared } from 'clickspec-generator/browser';
import type { Step, Target } from 'clickspec-generator/browser';
import { clickTarget, isMaskedField, targetFor, uniqueCss } from './locate.js';

declare global {
  interface Window {
    __clickspecContent?: boolean;
  }
}

type PartialStep = Omit<Step, 'id' | 't' | 'pageId'>;

const PAYMENT_HOSTS = /(^|\.)(stripe\.com|stripe\.network|paypal\.com|braintreegateway\.com|adyen\.com|checkout\.com|squareup\.com|klarna\.com)$/;

function framePath(): string[] | undefined {
  if (window.top === window) return undefined;
  const path: string[] = [];
  let w: Window = window;
  while (w !== w.top) {
    let sel: string;
    try {
      const fe = w.frameElement as HTMLIFrameElement | null;
      if (!fe) throw new Error('cross origin');
      if (fe.id) sel = `iframe#${CSS.escape(fe.id)}`;
      else if (fe.name) sel = `iframe[name="${fe.name}"]`;
      else if (fe.title) sel = `iframe[title="${fe.title}"]`;
      else sel = uniqueCss(fe);
    } catch {
      sel = `iframe[src*="${w.location.host}${w.location.pathname}"]`;
    }
    path.unshift(sel);
    try {
      w = w.parent;
      void w.location.href;
    } catch {
      break;
    }
  }
  return path;
}

if (!window.__clickspecContent) {
  window.__clickspecContent = true;
  let recording = false;
  let maskSelectors: string[] = [];
  let pickMode: 'mask' | 'secret' | undefined;
  const inPaymentFrame = window.top !== window && PAYMENT_HOSTS.test(location.hostname);
  const frames = framePath();

  const send = (step: PartialStep) => {
    if (!recording) return;
    if (inPaymentFrame) {
      void chrome.runtime.sendMessage({ type: 'warning', text: `A step inside a payment frame (${location.hostname}) was skipped.` });
      return;
    }
    const s: PartialStep = frames ? { ...step, framePath: frames } : step;
    void chrome.runtime.sendMessage({ type: 'step', step: s });
  };

  chrome.runtime.onMessage.addListener((msg: { type: string; recording?: boolean; maskSelectors?: string[]; mode?: 'mask' | 'secret' }) => {
    if (msg.type === 'state') {
      recording = !!msg.recording;
      maskSelectors = msg.maskSelectors ?? maskSelectors;
    } else if (msg.type === 'pick') {
      pickMode = msg.mode;
    }
  });
  // Network records can arrive before the background has told us whether we are recording.
  let known = false;
  const early: unknown[] = [];
  void chrome.runtime.sendMessage({ type: 'hello', top: window.top === window }).then(
    (state: { recording: boolean; maskSelectors: string[] } | undefined) => {
      known = true;
      if (state) {
        recording = state.recording;
        maskSelectors = state.maskSelectors;
      }
      if (recording) for (const entry of early) void chrome.runtime.sendMessage({ type: 'net', entry });
      early.length = 0;
    },
    () => {
      known = true;
    }
  );

  // Network records from the page script, checked by the shared bridge.
  listenBridge(
    window,
    (event) => {
      if (event.kind !== 'network') return;
      const entry = harEntryFromShared(event.data);
      if (!entry) return;
      if (!known) {
        early.push(entry);
        return;
      }
      if (recording) void chrome.runtime.sendMessage({ type: 'net', entry });
    },
    'clickspec'
  );

  const target = (el: Element): Target => targetFor(el, maskSelectors);
  const deepTarget = (e: Event): Element | undefined => {
    const first = e.composedPath()[0];
    return first instanceof Element ? first : undefined;
  };

  let pending: { el: HTMLInputElement | HTMLTextAreaElement; value: string } | undefined;
  let lastFlushed: { el: Element; value: string } | undefined;
  const flush = () => {
    if (!pending) return;
    const { el, value } = pending;
    pending = undefined;
    lastFlushed = { el, value };
    const t = target(el);
    const step: PartialStep = { type: 'fill', target: t };
    if (!t.masked) step.value = value;
    send(step);
  };

  let hoverTrigger: { el: Element; at: number } | undefined;
  let dragSource: Element | undefined;
  let lastClick: { el: Element; at: number } | undefined;

  const isTextField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement => {
    if (el instanceof HTMLTextAreaElement) return true;
    if (!(el instanceof HTMLInputElement)) return false;
    return ['text', 'email', 'password', 'search', 'tel', 'url', 'number', 'date', 'datetime-local', 'month', 'time', 'week', 'color', ''].includes(el.type);
  };
  const isToggle = (el: Element) => el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio');

  document.addEventListener(
    'click',
    (e) => {
      const raw = deepTarget(e);
      if (!raw) return;
      if (pickMode) {
        e.preventDefault();
        e.stopPropagation();
        const el = clickTarget(raw);
        const selector = uniqueCss(el);
        void chrome.runtime.sendMessage({ type: 'picked', mode: pickMode, selector });
        pickMode = undefined;
        return;
      }
      if (!recording || !e.isTrusted) return;
      const el = clickTarget(raw);
      if (isTextField(el) || el instanceof HTMLSelectElement || isToggle(el)) return;
      if (el instanceof HTMLInputElement && el.type === 'file') return;
      if (el instanceof HTMLLabelElement && el.control && (isToggle(el.control) || (el.control as HTMLInputElement).type === "file" || isTextField(el.control))) return;
      flush();
      if (hoverTrigger && Date.now() - hoverTrigger.at < 15000 && !hoverTrigger.el.contains(el) && hoverTrigger.el.parentElement?.contains(el)) {
        send({ type: 'hover', target: target(hoverTrigger.el) });
      }
      hoverTrigger = undefined;
      const step: PartialStep = { type: 'click', target: target(el) };
      if (el.tagName.toLowerCase() === 'canvas') {
        const r = el.getBoundingClientRect();
        step.position = { x: e.clientX - r.left, y: e.clientY - r.top };
        step.confidence = 'low';
      }
      lastClick = { el, at: Date.now() };
      send(step);
    },
    true
  );

  document.addEventListener(
    'dblclick',
    (e) => {
      const raw = deepTarget(e);
      if (!raw || !recording || !e.isTrusted) return;
      const el = clickTarget(raw);
      if (lastClick && lastClick.el === el && Date.now() - lastClick.at < 800) {
        void chrome.runtime.sendMessage({ type: 'dblclick', step: { type: 'dblclick', target: target(el), ...(frames ? { framePath: frames } : {}) } });
      }
    },
    true
  );

  document.addEventListener(
    'mouseover',
    (e) => {
      const raw = deepTarget(e);
      if (!raw) return;
      const trigger = raw.closest('[aria-haspopup], [data-clickspec-hover]');
      if (trigger) hoverTrigger = { el: trigger, at: Date.now() };
    },
    true
  );

  document.addEventListener(
    'input',
    (e) => {
      const el = deepTarget(e);
      if (!el || !recording || !isTextField(el)) return;
      if (pending && pending.el !== el) flush();
      pending = { el, value: el.value };
    },
    true
  );

  document.addEventListener(
    'change',
    (e) => {
      const el = deepTarget(e);
      if (!el || !recording) return;
      if (isTextField(el)) {
        if (!pending && lastFlushed && lastFlushed.el === el && lastFlushed.value === el.value) return;
        if (!pending || pending.el !== el) pending = { el, value: el.value };
        else pending.value = el.value;
        flush();
      } else if (el instanceof HTMLSelectElement) {
        flush();
        const values = Array.from(el.selectedOptions).map((o) => o.value);
        send({ type: 'select', target: target(el), values });
      } else if (el instanceof HTMLInputElement && el.type === 'checkbox') {
        flush();
        send({ type: el.checked ? 'check' : 'uncheck', target: target(el) });
      } else if (el instanceof HTMLInputElement && el.type === 'radio') {
        flush();
        send({ type: 'check', target: target(el) });
      } else if (el instanceof HTMLInputElement && el.type === 'file') {
        flush();
        send({ type: 'upload', target: target(el), files: Array.from(el.files ?? []).map((f) => f.name) });
      }
    },
    true
  );

  document.addEventListener(
    'focusout',
    (e) => {
      const el = deepTarget(e);
      if (pending && el === pending.el) flush();
    },
    true
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (!recording || !e.isTrusted) return;
      const el = deepTarget(e);
      if (!el) return;
      if (e.key === 'Enter' && el instanceof HTMLInputElement && isTextField(el)) {
        if (pending && pending.el === el) pending.value = el.value;
        else if (el.value && !isMaskedField(el, maskSelectors)) pending = { el, value: el.value };
        flush();
        send({ type: 'press', key: 'Enter', target: target(el) });
      } else if (e.key === 'Escape') {
        flush();
        send({ type: 'press', key: 'Escape' });
      }
    },
    true
  );

  document.addEventListener(
    'dragstart',
    (e) => {
      const el = deepTarget(e);
      if (el && recording) dragSource = clickTarget(el);
    },
    true
  );

  document.addEventListener(
    'drop',
    (e) => {
      const el = deepTarget(e);
      if (!el || !recording || !dragSource) return;
      const dst = el.closest('[data-testid], [role], [aria-label], section, ul, ol, div') ?? el;
      send({ type: 'drag', target: target(dragSource), dropTarget: target(dst) });
      dragSource = undefined;
    },
    true
  );
}
