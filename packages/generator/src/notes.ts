import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Bundle } from './schema.js';

export const noteCheckSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('textVisible'), value: z.string().min(1) }),
  z.object({ kind: z.literal('urlMatches'), value: z.string().min(1) }),
  z.object({ kind: z.literal('fieldValue'), selector: z.string().min(1), value: z.string() }),
  z.object({ kind: z.literal('count'), selector: z.string().min(1), count: z.number().int().nonnegative() })
]);
export type NoteCheck = z.infer<typeof noteCheckSchema>;

export const stepNoteSchema = z.object({
  step: z.string().min(1),
  title: z.string().min(1).optional(),
  checks: z.array(noteCheckSchema).optional()
});
export type StepNote = z.infer<typeof stepNoteSchema>;

export const recordingNotesSchema = z.object({
  version: z.literal(1),
  zipHash: z.string().min(1),
  steps: z.array(stepNoteSchema)
});
export type RecordingNotes = z.infer<typeof recordingNotesSchema>;

export function hashZip(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function notesPathFor(recordingPath: string): string {
  return recordingPath.replace(/\.zip$/i, '') + '.notes.json';
}

export function validateNotes(
  notes: RecordingNotes,
  bundle: Bundle,
  actualZipHash: string
): { valid: boolean; stale: boolean; warnings: string[]; errors: string[]; appliedNotes?: RecordingNotes } {
  if (notes.zipHash !== actualZipHash) {
    return {
      valid: true,
      stale: true,
      warnings: ['Ignored recording notes because the recording zip hash changed (stale notes.json).'],
      errors: []
    };
  }
  const stepIds = new Set(bundle.steps.map((s) => s.id));
  const corpus = JSON.stringify({
    name: bundle.meta.name,
    startUrl: bundle.meta.startUrl,
    steps: bundle.steps,
    har: bundle.har.log.entries.map((e) => ({ url: e.request.url, res: e.response.content.text }))
  }).toLowerCase();

  const errors: string[] = [];
  for (const s of notes.steps) {
    if (!stepIds.has(s.step)) {
      errors.push(`Step "${s.step}" does not exist in this recording.`);
      continue;
    }
    for (const c of s.checks ?? []) {
      if (c.kind === 'textVisible') {
        if (!corpus.includes(c.value.toLowerCase())) {
          errors.push(`Check textVisible "${c.value}" at step "${s.step}" was not found in the recording evidence.`);
        }
      } else if (c.kind === 'urlMatches') {
        const urls = [bundle.meta.startUrl, ...bundle.steps.map((st) => st.url ?? '')];
        if (!urls.some((u) => u.includes(c.value))) {
          errors.push(`Check urlMatches "${c.value}" at step "${s.step}" does not match any recorded URL.`);
        }
      }
    }
  }
  if (errors.length) {
    return { valid: false, stale: false, warnings: [], errors };
  }
  return { valid: true, stale: false, warnings: [], errors: [], appliedNotes: notes };
}
