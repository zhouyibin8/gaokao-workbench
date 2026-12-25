import { db } from './db';
import { dueSense, primarySense, senseTracks } from './dict';
import { dayStart } from './srs';
import type { VocabEntry } from './types';
import { localDay } from './variantDisplay';

export type PrintedWords = { at?: number; words?: [string, number][] };
export type PrintWord = VocabEntry & { printSense: number; printKind: '新词' | '复习词' | '补打' };

export function planVocabPrint(entries: VocabEntry[], history: PrintedWords[], now = Date.now()) {
  const today = localDay(now);
  const printedBefore = new Set(history.flatMap(h => (h.words || []).map(([lemma]) => lemma)));
  const printedToday = new Set(history.filter(h => h.at && localDay(h.at) === today)
    .flatMap(h => (h.words || []).map(([lemma]) => lemma)));
  const fresh: PrintWord[] = [];
  const weak: (PrintWord & { due: number })[] = [];
  const all: PrintWord[] = [];
  for (const entry of [...entries].sort((a, b) => b.addedAt - a.addedAt)) {
    const tracks = senseTracks(entry);
    const last = new Map<number, VocabEntry['reviews'][number]>();
    for (const review of entry.reviews) {
      const sense = review.sense ?? primarySense(entry);
      if (!last.has(sense) || last.get(sense)!.at <= review.at) last.set(sense, review);
    }
    const weakTrack = tracks.filter(track => {
      const review = last.get(track.sense);
      return track.nextReviewAt <= now && !!review && review.at >= dayStart(now, -30)
        && (!review.correct || review.rating === '慢' || review.rating === '半会' || review.rating === '不会');
    }).sort((a, b) => a.nextReviewAt - b.nextReviewAt)[0];
    const isNew = !printedBefore.has(entry.lemma) && entry.addedAt <= now;
    const newTrack = tracks.find(track => track.step === 0 && !last.has(track.sense));
    const row: PrintWord = {
      ...entry,
      printSense: isNew ? newTrack?.sense ?? dueSense(entry).sense : weakTrack?.sense ?? dueSense(entry).sense,
      printKind: isNew ? '新词' : weakTrack ? '复习词' : '补打',
    };
    all.push(row);
    if (printedToday.has(entry.lemma)) continue;
    if (isNew) fresh.push(row);
    else if (weakTrack) weak.push({ ...row, due: weakTrack.nextReviewAt });
  }
  weak.sort((a, b) => a.due - b.due);
  const recommended: PrintWord[] = [];
  if (!fresh.length) recommended.push(...weak.slice(0, 5));
  else for (let i = 0; i < fresh.length; i += 3) {
    recommended.push(...fresh.slice(i, i + 3));
    const old = weak[i / 3];
    if (old) recommended.push(old);
  }
  const pendingToday = fresh.filter(word => localDay(word.addedAt) === today).length;
  return { all, recommended, printedToday, pendingToday, pendingEarlier: fresh.length - pendingToday };
}

export async function loadVocabPrint(now = Date.now()) {
  const [entries, rows] = await Promise.all([db.vocab.toArray(), db.kv.where('key').startsWith('paper:').toArray()]);
  return planVocabPrint(entries, rows.map(row => row.value as PrintedWords), now);
}

export function selectPrintWords(plan: ReturnType<typeof planVocabPrint>, overrides: Record<string, boolean>) {
  return [
    ...plan.recommended.filter(word => overrides[word.lemma] !== false),
    ...plan.all.filter(word => overrides[word.lemma] === true && !plan.recommended.some(row => row.lemma === word.lemma)),
  ];
}

export function confirmVocabPrint(title: string, words: PrintWord[], now = Date.now()) {
  const pairs = words.map(word => [word.lemma, word.printSense]);
  return db.kv.put({ key: 'paper:' + localDay(now) + ':vocab:' + JSON.stringify(pairs), value: { title, at: now, words: pairs, variants: [] } });
}
