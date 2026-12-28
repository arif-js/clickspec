import type { Candidate, LocatorKind, Target } from './schema.js';

export const LOCATOR_RANK: LocatorKind[] = ['testid', 'role', 'label', 'placeholder', 'text', 'css', 'position'];

export interface PickedLocator {
  candidate: Candidate;
  code: string;
  warning?: string;
}

export interface PickedCandidates {
  primary: Candidate;
  candidates: Candidate[];
  codes: string[];
  role?: string;
  warning?: string;
}

function q(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}

/** Sort candidates so the most stable one comes first. Stable sort keeps the recorder's order within a kind. */
export function rankCandidates(candidates: Candidate[]): Candidate[] {
  return candidates
    .map((c, i) => ({ c, i }))
    .sort((a, b) => LOCATOR_RANK.indexOf(a.c.kind) - LOCATOR_RANK.indexOf(b.c.kind) || a.i - b.i)
    .map((x) => x.c);
}

/** Determine the expected ARIA role for a recorded target, used to guard self-healing. */
export function recordedRole(target: Target): string | undefined {
  const roleCand = target.candidates.find((c) => c.kind === 'role');
  if (roleCand) return roleCand.value.toLowerCase();
  const tag = target.tag?.toLowerCase();
  if (tag === 'button') return 'button';
  if (tag === 'a') return 'link';
  if (tag === 'select') return 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'input') {
    const t = target.inputType?.toLowerCase();
    if (t === 'checkbox') return 'checkbox';
    if (t === 'radio') return 'radio';
    if (t === 'button' || t === 'submit' || t === 'reset') return 'button';
    return 'textbox';
  }
  return undefined;
}

export function candidateCode(c: Candidate, root = 'page'): string {
  switch (c.kind) {
    case 'testid':
      return `${root}.getByTestId(${q(c.value)})`;
    case 'role':
      return c.name
        ? `${root}.getByRole(${q(c.value)}, { name: ${q(c.name)}, exact: true })`
        : `${root}.getByRole(${q(c.value)})`;
    case 'label':
      return `${root}.getByLabel(${q(c.value)}, { exact: true })`;
    case 'placeholder':
      return `${root}.getByPlaceholder(${q(c.value)}, { exact: true })`;
    case 'text':
      return `${root}.getByText(${q(c.value)}, { exact: true })`;
    case 'css':
      return `${root}.locator(${q(c.value)})`;
    case 'position':
      return `${root}.locator(${q(c.value)})`;
  }
}

/** Pick the most stable locator, and warn when only a CSS selector is left. */
export function pickLocator(target: Target, root = 'page'): PickedLocator {
  const ranked = rankCandidates(target.candidates);
  const best = ranked[0];
  if (!best) throw new Error('A step target has no locator candidates');
  const picked: PickedLocator = { candidate: best, code: candidateCode(best, root) };
  if (best.kind === 'css') {
    picked.warning = `Only a CSS selector was found (${best.value}). It may break when class names change; add a data-testid to this element.`;
  }
  if (target.inShadow === 'closed') {
    picked.warning = `${picked.warning ? `${picked.warning} ` : ''}The element is inside a closed shadow root, which tests cannot reach reliably.`;
  }
  return picked;
}

/** Pick the primary locator plus up to maxFallbacks ranked fallback locators for self-healing. */
export function pickLocatorCandidates(target: Target, root = 'page', maxFallbacks = 3): PickedCandidates {
  const ranked = rankCandidates(target.candidates);
  const best = ranked[0];
  if (!best) throw new Error('A step target has no locator candidates');
  const seen = new Set<string>();
  const picked: Candidate[] = [];
  const codes: string[] = [];
  for (const c of ranked) {
    const code = candidateCode(c, root);
    if (seen.has(code)) continue;
    seen.add(code);
    picked.push(c);
    codes.push(code);
    if (picked.length >= 1 + maxFallbacks) break;
  }
  const role = recordedRole(target);
  const single = pickLocator(target, root);
  return {
    primary: best,
    candidates: picked,
    codes,
    ...(role ? { role } : {}),
    ...(single.warning ? { warning: single.warning } : {})
  };
}

export function frameRoot(framePath: string[] | undefined, pageVar: string): string {
  let root = pageVar;
  for (const sel of framePath ?? []) root = `${root}.frameLocator(${q(sel)})`;
  return root;
}

export { q as quote };
