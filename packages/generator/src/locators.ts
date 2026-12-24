import type { Candidate, LocatorKind, Target } from './schema.js';

export const LOCATOR_RANK: LocatorKind[] = ['testid', 'role', 'label', 'placeholder', 'text', 'css', 'position'];

export interface PickedLocator {
  candidate: Candidate;
  code: string;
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

export function frameRoot(framePath: string[] | undefined, pageVar: string): string {
  let root = pageVar;
  for (const sel of framePath ?? []) root = `${root}.frameLocator(${q(sel)})`;
  return root;
}

export { q as quote };
