import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { relativePath } from './playwright.js';

export interface HealNote {
  test: string;
  step: string;
  file: string;
  line?: number;
  from: string;
  to: string;
  matched: number;
  role?: string;
  at: string;
}

export interface HealProposal {
  file: string;
  relFile: string;
  step: string;
  test: string;
  from: string;
  to: string;
  count: number;
  role?: string;
  lineIndex: number;
  lineBefore: string;
  lineAfter: string;
  status: 'ready' | 'skipped';
  reason?: string;
}

export function defaultHealsFile(root: string): string {
  return process.env.CLICKSPEC_HEALS_FILE ?? path.join(root, 'test-results', 'clickspec', 'heals.json');
}

export function readHeals(root: string, healsFile?: string): HealNote[] {
  const file = healsFile ?? defaultHealsFile(root);
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? (parsed as HealNote[]) : [];
  } catch {
    return [];
  }
}

/** Promote `to` to the primary locator inside a `cs.locate(...)` call on a single line. */
function promoteLocatorInLine(line: string, from: string, to: string): string | undefined {
  const fromIdx = line.indexOf(from);
  const toIdx = line.indexOf(to);
  if (fromIdx === -1 || toIdx === -1 || fromIdx >= toIdx) return undefined;
  const escapedTo = to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Move `to` to the front of the candidates array while preserving the remaining items.
  let next = line.replace(new RegExp(`,\\s*${escapedTo}`), '');
  if (next === line) return undefined;
  next = next.replace(from, `${to}, ${from}`);
  // Also swap in labels array if present.
  const quotedFrom = `'${from.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const quotedTo = `'${to.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (next.includes(quotedFrom) && next.includes(quotedTo)) {
    const escQuotedTo = quotedTo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const swapped = next.replace(new RegExp(`,\\s*${escQuotedTo}`), '').replace(quotedFrom, `${quotedTo}, ${quotedFrom}`);
    next = swapped;
  }
  return next;
}

/** Group heal notes by (file, step, from, to) and build reviewable diffs without writing anything. */
export function proposeHeals(root: string, healsFile?: string): HealProposal[] {
  const notes = readHeals(root, healsFile);
  const groups = new Map<string, { note: HealNote; count: number }>();
  for (const n of notes) {
    const key = `${n.file}::${n.step}::${n.from}::${n.to}`;
    const existing = groups.get(key);
    if (existing) existing.count += 1;
    else groups.set(key, { note: n, count: 1 });
  }
  const proposals: HealProposal[] = [];
  for (const { note, count } of groups.values()) {
    const absFile = path.isAbsolute(note.file) ? note.file : path.resolve(root, note.file);
    const relFile = relativePath(root, absFile);
    if (!existsSync(absFile)) {
      proposals.push({
        file: absFile,
        relFile,
        step: note.step,
        test: note.test,
        from: note.from,
        to: note.to,
        count,
        ...(note.role ? { role: note.role } : {}),
        lineIndex: -1,
        lineBefore: '',
        lineAfter: '',
        status: 'skipped',
        reason: 'Spec file no longer exists.'
      });
      continue;
    }
    const lines = readFileSync(absFile, 'utf8').split('\n');
    const stepMarker = `'${note.step}'`;
    const idx = lines.findIndex((l) => l.includes('cs.locate(') && l.includes(stepMarker) && l.includes(note.from) && l.includes(note.to));
    if (idx === -1) {
      proposals.push({
        file: absFile,
        relFile,
        step: note.step,
        test: note.test,
        from: note.from,
        to: note.to,
        count,
        ...(note.role ? { role: note.role } : {}),
        lineIndex: -1,
        lineBefore: '',
        lineAfter: '',
        status: 'skipped',
        reason: 'Spec line was edited since the heal was recorded.'
      });
      continue;
    }
    const before = lines[idx]!;
    const after = promoteLocatorInLine(before, note.from, note.to);
    if (!after || after === before) {
      proposals.push({
        file: absFile,
        relFile,
        step: note.step,
        test: note.test,
        from: note.from,
        to: note.to,
        count,
        ...(note.role ? { role: note.role } : {}),
        lineIndex: idx,
        lineBefore: before,
        lineAfter: before,
        status: 'skipped',
        reason: 'Could not safely rewrite this line.'
      });
      continue;
    }
    proposals.push({
      file: absFile,
      relFile,
      step: note.step,
      test: note.test,
      from: note.from,
      to: note.to,
      count,
      ...(note.role ? { role: note.role } : {}),
      lineIndex: idx,
      lineBefore: before,
      lineAfter: after,
      status: 'ready'
    });
  }
  return proposals;
}

/** Apply approved heal proposals, re-checking each line still matches before rewriting. */
export function applyHeals(proposals: HealProposal[]): { applied: HealProposal[]; skipped: HealProposal[] } {
  const applied: HealProposal[] = [];
  const skipped: HealProposal[] = [];
  const byFile = new Map<string, HealProposal[]>();
  for (const p of proposals) {
    if (p.status !== 'ready') {
      skipped.push(p);
      continue;
    }
    const list = byFile.get(p.file) ?? [];
    list.push(p);
    byFile.set(p.file, list);
  }
  for (const [file, list] of byFile) {
    if (!existsSync(file)) {
      for (const p of list) skipped.push({ ...p, status: 'skipped', reason: 'Spec file disappeared before apply.' });
      continue;
    }
    const lines = readFileSync(file, 'utf8').split('\n');
    let changed = false;
    for (const p of list) {
      if (lines[p.lineIndex] !== p.lineBefore) {
        skipped.push({ ...p, status: 'skipped', reason: 'Spec line changed since review.' });
        continue;
      }
      lines[p.lineIndex] = p.lineAfter;
      applied.push(p);
      changed = true;
    }
    if (changed) writeFileSync(file, lines.join('\n'));
  }
  return { applied, skipped };
}
