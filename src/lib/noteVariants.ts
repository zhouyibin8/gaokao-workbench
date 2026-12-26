import { db } from './db';
import type { NoteSubject, Variant } from './types';

export const NOTE_VARIANTS_KEY = 'noteVariants';

export type PracticeSource = { kind: 'mistake' | 'note'; id: string; title: string; subject: NoteSubject };

export interface NoteVariant extends Variant {
  pid: string;
  sources: PracticeSource[];
  groupId: string;
  requestId?: string;
  subject: NoteSubject;
  nextReviewAt?: number;
  submission?: { choice: string[]; work?: string; moreWork?: string[]; workText?: string };
  attempts?: { at: number; correct: boolean; choice?: string[]; workText?: string }[];
}

export async function getNoteVariants(): Promise<NoteVariant[]> {
  return (await db.kv.get(NOTE_VARIANTS_KEY))?.value as NoteVariant[] | undefined || [];
}

export async function updateNoteVariant(id: string, update: (current: NoteVariant) => NoteVariant) {
  await db.transaction('rw', db.kv, async () => {
    const rows = await getNoteVariants();
    await db.kv.put({ key: NOTE_VARIANTS_KEY, value: rows.map(row => row.pid === id ? update(row) : row) });
  });
}

export function isNewVariant(variant: Pick<Variant, 'doneAt'>): boolean {
  return !variant.doneAt;
}

export function isDueVariantReview(variant: Pick<NoteVariant, 'doneAt' | 'nextReviewAt'>, now = Date.now()): boolean {
  return !!variant.doneAt && !!variant.nextReviewAt && variant.nextReviewAt <= now;
}

export function submissionImages(submission?: NoteVariant['submission']): string[] {
  return submission ? [...(submission.work ? [submission.work] : []), ...(submission.moreWork || [])] : [];
}
