/**
 * 拍照选生词：把照片转写出来的英文切成可以点的词，记住原句，判断是不是已经在单词本里。
 * 草稿（转写的文字、选了哪些词）存在 kv，离开页面再回来还在；照片本身不存（省空间）。
 */
import { db } from './db';
import { addToVocab, lookup, normWord } from './dict';
import type { VocabEntry } from './types';

export const PHOTO_KEY = 'vocabPhoto';
export interface PhotoPick {
  /** 点的词形（或拖选的短语），原样 */
  word: string;
  /** 它所在的那一句，存进单词本当例句 */
  sentence: string;
}
export interface PhotoDraft {
  text: string;
  source: string;
  picks: PhotoPick[];
  at: number;
}

export async function loadPhotoDraft(): Promise<PhotoDraft | null> {
  return ((await db.kv.get(PHOTO_KEY))?.value as PhotoDraft | undefined) || null;
}
export async function savePhotoDraft(d: PhotoDraft | null) {
  if (d) await db.kv.put({ key: PHOTO_KEY, value: {
    text: d.text, source: d.source, at: d.at,
    picks: d.picks.map(({ word, sentence }) => ({ word, sentence })),
  } });
  else await db.kv.delete(PHOTO_KEY);
}

export interface Token {
  /** 在全文里的起止位置 */
  s: number;
  e: number;
  /** 是英文单词（可以点）还是空格、标点、中文 */
  word: boolean;
  text: string;
}
const WORD_RE = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let at = 0;
  for (const m of text.matchAll(WORD_RE)) {
    const s = m.index!;
    if (s > at) out.push({ s: at, e: s, word: false, text: text.slice(at, s) });
    out.push({ s, e: s + m[0].length, word: true, text: m[0] });
    at = s + m[0].length;
  }
  if (at < text.length) out.push({ s: at, e: text.length, word: false, text: text.slice(at) });
  return out;
}

/** 位置 at 所在的那一句（. ! ? 或空行断句；转写里的单个换行当空格） */
export function sentenceAt(text: string, at: number): string {
  const end = (i: number) => (/[.!?]/.test(text[i]) && (i + 1 >= text.length || /[\s"”’)]/.test(text[i + 1]))) || (text[i] === '\n' && text[i + 1] === '\n');
  let s = at;
  while (s > 0 && !end(s - 1)) s--;
  let e = at;
  while (e < text.length && !end(e)) e++;
  return text.slice(s, Math.min(text.length, e + 1)).replace(/\s+/g, ' ').trim();
}

/** 简单还原词形，用来判断「单词本里已经有了」（不查词典，只是提示） */
export function stems(w: string): string[] {
  const x = normWord(w).toLowerCase();
  const out = new Set([x]);
  if (x.endsWith('ies')) out.add(x.slice(0, -3) + 'y');
  if (x.endsWith('ves')) (out.add(x.slice(0, -3) + 'f'), out.add(x.slice(0, -3) + 'fe'));
  if (x.endsWith('es')) out.add(x.slice(0, -2));
  if (x.endsWith('s')) out.add(x.slice(0, -1));
  if (x.endsWith('ied')) out.add(x.slice(0, -3) + 'y');
  if (x.endsWith('ed')) (out.add(x.slice(0, -2)), out.add(x.slice(0, -1)));
  if (x.endsWith('ing')) (out.add(x.slice(0, -3)), out.add(x.slice(0, -3) + 'e'));
  if (/(\w)\1(ed|ing)$/.test(x)) out.add(x.replace(/(\w)\1(ed|ing)$/, '$1'));
  return [...out];
}
export function bookSet(vs: VocabEntry[]): Set<string> {
  const s = new Set<string>();
  for (const v of vs) {
    s.add(v.lemma);
    s.add(v.card.word.toLowerCase());
    for (const f of Object.values(v.card.forms || {})) if (typeof f === 'string') s.add(f.toLowerCase());
  }
  return s;
}
export const inBook = (set: Set<string>, w: string) => stems(w).some((x) => set.has(x));

/** 加一个；同一个词（不分大小写）只留第一次点的那句 */
export function togglePick(picks: PhotoPick[], p: PhotoPick): PhotoPick[] {
  const k = normWord(p.word).toLowerCase();
  return picks.some((x) => normWord(x.word).toLowerCase() === k) ? picks.filter((x) => normWord(x.word).toLowerCase() !== k) : [...picks, p];
}

/** 一个一个查词、加进单词本（连原句）；返回加了几个、本来就有几个、哪些失败了 */
export async function addPicks(picks: PhotoPick[], source: string, onProgress?: (i: number, n: number, w: string) => void) {
  const before = new Set((await db.vocab.toArray()).map((v) => v.lemma));
  let added = 0;
  let had = 0;
  const failed: { pick: PhotoPick; err: unknown }[] = [];
  for (let i = 0; i < picks.length; i++) {
    const p = picks[i];
    onProgress?.(i + 1, picks.length, p.word);
    try {
      const r = await lookup(p.word, p.sentence);
      const e = await addToVocab(r.card, r.level, { sentence: p.sentence, form: normWord(p.word), source, sense: r.sense });
      if (before.has(e.lemma)) had++;
      else {
        added++;
        before.add(e.lemma);
      }
    } catch (err) {
      failed.push({ pick: p, err });
    }
  }
  return { added, had, failed };
}
