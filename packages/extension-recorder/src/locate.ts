// Builds stable locator candidates for an element, best first. Runs in the page (content script).
import type { Candidate, Target } from 'clickspec-generator/browser';

type Root = Document | ShadowRoot;

const TESTID_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa'];
const NAME_FROM_CONTENT = new Set(['button', 'link', 'heading', 'checkbox', 'radio', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'cell', 'switch', 'treeitem', 'tooltip', 'columnheader', 'rowheader']);
const HASHED = /(^|[-_])[a-zA-Z0-9]{5,}$|^css-|^sc-|__[a-zA-Z0-9]{5}$|[A-Z0-9]{6,}/;

export function norm(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').trim();
}

export function implicitRole(el: Element): string | undefined {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit.split(' ')[0];
  const tag = el.tagName.toLowerCase();
  if (tag === 'button') return 'button';
  if (tag === 'a' && el.hasAttribute('href')) return 'link';
  if (tag === 'select') return (el as HTMLSelectElement).multiple ? 'listbox' : 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (/^h[1-6]$/.test(tag)) return 'heading';
  if (tag === 'li') return 'listitem';
  if (tag === 'img' && el.getAttribute('alt')) return 'img';
  if (tag === 'summary') return 'button';
  if (tag === 'input') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'range') return 'slider';
    if (type === 'number') return 'spinbutton';
    if (type === 'search') return 'searchbox';
    if (['text', 'email', 'tel', 'url'].includes(type)) return 'textbox';
  }
  return undefined;
}

function labelText(el: Element): string {
  const input = el as HTMLInputElement;
  if (input.labels && input.labels.length) {
    const label = input.labels[0]!;
    const clone = label.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('input, select, textarea').forEach((n) => n.remove());
    return norm(clone.textContent);
  }
  return '';
}

export function accessibleName(el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return norm(aria);
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const root = el.getRootNode() as Root;
    const text = by
      .split(/\s+/)
      .map((id) => norm((root as Document).getElementById?.(id)?.textContent))
      .join(' ');
    if (norm(text)) return norm(text);
  }
  const tag = el.tagName.toLowerCase();
  if (['input', 'select', 'textarea'].includes(tag)) {
    const type = (el as HTMLInputElement).type;
    if (tag === 'input' && ['button', 'submit', 'reset'].includes(type)) return norm((el as HTMLInputElement).value);
    return labelText(el) || norm(el.getAttribute('title'));
  }
  if (tag === 'img') return norm(el.getAttribute('alt'));
  return norm((el as HTMLElement).innerText ?? el.textContent) || norm(el.getAttribute('title'));
}

function allElements(root: Root): Element[] {
  return Array.from(root.querySelectorAll('*'));
}

function countRole(root: Root, role: string, name: string): number {
  let n = 0;
  for (const e of allElements(root)) if (implicitRole(e) === role && accessibleName(e) === name && isVisible(e)) n++;
  return n;
}

function countText(root: Root, text: string): number {
  let n = 0;
  for (const e of allElements(root)) {
    if (!isVisible(e)) continue;
    if (norm((e as HTMLElement).innerText) !== text) continue;
    // Count only the innermost elements with this text, as Playwright's getByText does.
    const childSame = Array.from(e.children).some((c) => norm((c as HTMLElement).innerText) === text);
    if (!childSame) n++;
  }
  return n;
}

function countLabel(root: Root, text: string): number {
  let n = 0;
  for (const e of allElements(root)) {
    const tag = e.tagName.toLowerCase();
    if (!['input', 'select', 'textarea'].includes(tag)) continue;
    if (labelText(e) === text || norm(e.getAttribute('aria-label')) === text) n++;
  }
  return n;
}

export function isVisible(el: Element): boolean {
  const h = el as HTMLElement;
  if (!h.getBoundingClientRect) return true;
  const r = h.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return false;
  const style = getComputedStyle(h);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

function cssEscape(s: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);
}

export function uniqueCss(el: Element): string {
  const root = el.getRootNode() as Root;
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.nodeType === 1 && cur !== (root as Document).documentElement) {
    const tag = cur.tagName.toLowerCase();
    if (cur.id && !HASHED.test(cur.id) && root.querySelectorAll(`#${cssEscape(cur.id)}`).length === 1) {
      parts.unshift(`#${cssEscape(cur.id)}`);
      break;
    }
    let part = tag;
    const name = cur.getAttribute('name');
    if (name && ['input', 'select', 'textarea', 'iframe'].includes(tag)) part += `[name="${name}"]`;
    else {
      const parent: Element | null = cur.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
      }
    }
    parts.unshift(part);
    const sel = parts.join(' > ');
    try {
      if (root.querySelectorAll(sel).length === 1) return sel;
    } catch {
      // keep going
    }
    cur = cur.parentElement;
  }
  return parts.join(' > ');
}

export function candidatesFor(el: Element): Candidate[] {
  const root = el.getRootNode() as Root;
  const out: Candidate[] = [];
  for (const attr of TESTID_ATTRS) {
    const v = el.getAttribute(attr);
    if (v && root.querySelectorAll(`[${attr}="${v.replace(/"/g, '\\"')}"]`).length === 1) {
      if (attr === 'data-testid') out.push({ kind: 'testid', value: v });
      else out.push({ kind: 'css', value: `[${attr}="${v}"]` });
      break;
    }
  }
  const role = implicitRole(el);
  const name = accessibleName(el);
  const authored = el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby');
  const nameAllowed = !!role && (NAME_FROM_CONTENT.has(role) || authored || ['input', 'select', 'textarea'].includes(el.tagName.toLowerCase()));
  if (role && name && nameAllowed && name.length <= 80 && countRole(root, role, name) === 1) out.push({ kind: 'role', value: role, name });
  const tag = el.tagName.toLowerCase();
  if (['input', 'select', 'textarea'].includes(tag)) {
    const label = labelText(el) || norm(el.getAttribute('aria-label'));
    if (label && countLabel(root, label) === 1) out.push({ kind: 'label', value: label });
    const ph = el.getAttribute('placeholder');
    if (ph && root.querySelectorAll(`[placeholder="${ph.replace(/"/g, '\\"')}"]`).length === 1) out.push({ kind: 'placeholder', value: ph });
  } else {
    const text = norm((el as HTMLElement).innerText);
    if (text && text.length <= 60 && countText(root, text) === 1) out.push({ kind: 'text', value: text });
  }
  out.push({ kind: 'css', value: uniqueCss(el) });
  return out;
}

const CLICKABLE =
  'button, a[href], input, select, textarea, summary, label, [role=button], [role=link], [role=menuitem], [role=tab], [role=option], [role=checkbox], [role=switch], [data-testid], li, [onclick]';

export function clickTarget(raw: Element): Element {
  return raw.closest(CLICKABLE) ?? raw;
}

export function isMaskedField(el: Element, extraSelectors: string[]): boolean {
  const input = el as HTMLInputElement;
  if (input.type === 'password') return true;
  const ac = (el.getAttribute('autocomplete') ?? '').toLowerCase();
  if (/^cc-|current-password|new-password|one-time-code/.test(ac)) return true;
  if (el.closest('[data-clickspec-mask], [data-private], .clickspec-mask')) return true;
  return extraSelectors.some((s) => {
    try {
      return el.matches(s) || !!el.closest(s);
    } catch {
      return false;
    }
  });
}

export function targetFor(el: Element, maskSelectors: string[]): Target {
  const root = el.getRootNode();
  const tag = el.tagName.toLowerCase();
  const target: Target = { candidates: candidatesFor(el), tag };
  const type = (el as HTMLInputElement).type;
  if (tag === 'input' && type) target.inputType = type.toLowerCase();
  const ac = el.getAttribute('autocomplete');
  if (ac) target.autocomplete = ac;
  if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) target.inShadow = 'open';
  else if (tag.includes('-') && !(el as HTMLElement).shadowRoot && customElements.get(tag)) target.inShadow = 'closed';
  if (isMaskedField(el, maskSelectors)) target.masked = true;
  return target;
}
