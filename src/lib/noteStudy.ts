/**
 * 截图 Note 的阅读和复习：间隔复习的排期、遮挡框、搜索。
 * 妹妹的 Note 大多是在笔记 App 里手写、截图贴进来的，所以复习靠「先回想 → 看图（重点遮住，点开）→ 自评」。
 */
import { dayStart } from './srs';
import type { MaskRect, Note, NoteRating, NoteReview } from './types';

/** 记得一次往后推：1、3、7、14、30、60 天 */
export const NOTE_INTERVALS = [1, 3, 7, 14, 30, 60];

export function enrollNote(now: number): NoteReview {
  return { step: 0, nextReviewAt: dayStart(now, 1), history: [] };
}

/** 记得 → 升一档；模糊 → 不升档，间隔减半（至少 1 天）；忘了 → 回到第 0 档，明天再看 */
export function rateNote(r: NoteReview, rating: NoteRating, now: number): NoteReview {
  const last = NOTE_INTERVALS.length - 1;
  let step = r.step;
  let days: number;
  if (rating === '记得') {
    step = Math.min(step + 1, last);
    days = NOTE_INTERVALS[step];
  } else if (rating === '模糊') days = Math.max(1, Math.ceil(NOTE_INTERVALS[Math.min(step, last)] / 2));
  else {
    step = 0;
    days = 1;
  }
  return { step, nextReviewAt: dayStart(now, days), history: [...r.history, { at: now, rating }] };
}

export function dueNotes(notes: Note[], now: number): Note[] {
  return notes.filter((n) => n.review && n.review.nextReviewAt <= now).sort((a, b) => a.review!.nextReviewAt - b.review!.nextReviewAt || a.updatedAt - b.updatedAt);
}

/** 先回想时的提示：Note 里的二、三级标题 */
export function noteHeadings(md: string): string[] {
  return [...md.matchAll(/^#{2,3}\s+(.+)$/gm)].map((m) => m[1].replace(/[*=`$]/g, '').trim()).filter(Boolean);
}

const IMG_RE = /!\[[^\]]*\]\(img:([\w-]+)\)/g;
export function noteImages(md: string): string[] {
  return [...md.matchAll(IMG_RE)].map((m) => m[1]);
}

/** 正文去掉图片和排版符号以后还剩多少字（判断是不是「截图为主」的 Note） */
export function plainText(md: string): string {
  return md
    .replace(IMG_RE, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#\s+.*$/m, '')
    .replace(/[#*>|`=$_~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function maskCount(n: Pick<Note, 'masks' | 'markdown'>): number {
  const used = new Set(noteImages(n.markdown));
  return Object.entries(n.masks || {}).reduce((s, [id, xs]) => s + (used.has(id) ? xs.length : 0), 0);
}

/** 两个点（0–1）拉出的框；太小的（手抖点了一下）不算 */
export function rectFrom(a: [number, number], b: [number, number]): MaskRect | null {
  const c = (v: number) => Math.max(0, Math.min(1, v));
  const x = c(Math.min(a[0], b[0]));
  const y = c(Math.min(a[1], b[1]));
  const w = c(Math.max(a[0], b[0])) - x;
  const h = c(Math.max(a[1], b[1])) - y;
  return w < 0.015 || h < 0.008 ? null : [x, y, w, h];
}

export interface NoteHit {
  note: Note;
  /** 命中的那一段，前后带一点上下文 */
  snippet: string;
  /** 命中在图片识别出的文字里 */
  inImage: boolean;
}

/** 搜标题、正文、图片识别出的文字。空格分开的几个词都要出现 */
export function searchNotes(notes: Note[], q: string): NoteHit[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return notes.map((note) => ({ note, snippet: '', inImage: false }));
  const out: NoteHit[] = [];
  for (const note of notes) {
    const body = plainText(note.markdown);
    const imgs = Object.values(note.imageText || {}).join(' ').replace(/\s+/g, ' ');
    const hay = `${note.title} ${body} ${imgs}`.toLowerCase();
    if (!terms.every((t) => hay.includes(t))) continue;
    const t0 = terms[0];
    let src = body;
    let i = body.toLowerCase().indexOf(t0);
    let inImage = false;
    if (i < 0) {
      i = imgs.toLowerCase().indexOf(t0);
      if (i >= 0) {
        src = imgs;
        inImage = true;
      }
    }
    const snippet = i < 0 ? '' : (i > 20 ? '…' : '') + src.slice(Math.max(0, i - 20), i + t0.length + 40) + (i + t0.length + 40 < src.length ? '…' : '');
    out.push({ note, snippet, inImage });
  }
  return out;
}

/** 同一尺寸的截图记住上次的裁剪框（笔记 App 的工具栏、状态栏每次都在同一个位置） */
const CROP_KEY = (w: number, h: number) => `shotCrop:${w}x${h}`;
export type CropBox = [number, number, number, number]; // 0–1000：x0, y0, x1, y1
export function rememberedCrop(w: number, h: number): CropBox | null {
  try {
    const v = JSON.parse(localStorage.getItem(CROP_KEY(w, h)) || 'null');
    return Array.isArray(v) && v.length === 4 ? (v as CropBox) : null;
  } catch {
    return null;
  }
}
export function rememberCrop(w: number, h: number, b: CropBox | null) {
  if (b) localStorage.setItem(CROP_KEY(w, h), JSON.stringify(b));
  else localStorage.removeItem(CROP_KEY(w, h));
}
