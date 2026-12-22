/**
 * 随手摘录（Clip to Note）：在哪一页就在哪一页，把文字、批注、截图、草图存进某篇 Note，不跳页。
 * 摘进去的东西先放在 Note 末尾「📥 待整理摘录」下面，每条带出处链接（点了跳回原题 / 原作文 / 课本那一页）；
 * 攒多了点「✨ 整理摘录」让 AI 并进正文。
 */
import { useEffect } from 'react';
import { db } from './db';
import { uid } from './mistakes';
import { topicKey } from './curriculum/knowledge';
import type { Note, NoteSubject } from './types';

export const INBOX_CAT = '随手摘';
export const INBOX_HEAD = '## 📥 待整理摘录';

export interface ClipSource {
  /** 显示的出处，如「物理错题 · 12-20」「生物必修1 P52」「读后续写 · 批注 3」 */
  label: string;
  /** 点出处跳回去：#/m/ID、#/essay/ID、#/tb/BOOK/PDF、#/note/ID */
  href?: string;
}

export interface Clip {
  subject?: NoteSubject;
  /** 来源挂的知识点（用来猜放进哪篇 Note） */
  nodeIds?: string[];
  /** 来源错题 id（同样用来猜） */
  mistakeId?: string;
  /** 猜分类用：写作素材 / 高频错误 / 方法与模型 / 实验… */
  hint?: string;
  /** 小标题（可空） */
  title?: string;
  /** 正文 Markdown（可以是空的，只有图片） */
  markdown: string;
  /** 截图、草图：存进 images 表，正文里写 ![](img:id) */
  images?: Blob[];
  /** 已经在 images 表里的图（错题里的草图）：复制一份挂到 Note 下 */
  imageIds?: string[];
  source?: ClipSource;
}

// ---------------- 页面上下文：当前页面是什么（划选摘录时用来带出处、猜科目） ----------------
export interface ClipContext {
  subject?: NoteSubject;
  nodeIds?: string[];
  mistakeId?: string;
  hint?: string;
  source?: ClipSource;
}
const stack: ClipContext[] = [];
export const clipContext = (): ClipContext => stack[stack.length - 1] || {};
/** 页面（或盖在上面的课本弹窗）声明自己是什么；离开时自动撤掉 */
export function useClipContext(ctx: ClipContext | null, deps: unknown[]) {
  useEffect(() => {
    if (!ctx) return;
    stack.push(ctx);
    return () => {
      const i = stack.lastIndexOf(ctx);
      if (i >= 0) stack.splice(i, 1);
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---------------- 打开抽屉 ----------------
type Listener = (c: Clip) => void;
let listener: Listener | null = null;
export const onClip = (l: Listener | null) => (listener = l);
/** 弹出「存入 Note」抽屉；没传科目、出处的用当前页面的 */
export function openClip(c: Clip) {
  const ctx = clipContext();
  listener?.({ ...ctx, ...c, source: c.source || ctx.source, subject: c.subject || ctx.subject, nodeIds: c.nodeIds || ctx.nodeIds });
}

export const shortDate = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}`;
};

// ---------------- 放哪篇：按科目、知识点、分类、来源错题打分 ----------------
export function scoreNote(n: Note, c: Pick<Clip, 'subject' | 'nodeIds' | 'mistakeId' | 'hint'>): number {
  if (c.subject && n.subject !== c.subject) return -1;
  let s = 0;
  const keys = new Set((c.nodeIds || []).map(topicKey));
  if (n.nodeId) {
    if (c.nodeIds?.includes(n.nodeId)) s += 6;
    else if (keys.has(topicKey(n.nodeId)) || keys.has(n.nodeId)) s += 4;
  }
  if (c.hint && n.category === c.hint) s += 2;
  if (c.mistakeId && n.fromMistakes?.includes(c.mistakeId)) s += 3;
  return s;
}

/** 候选 Note：分高的在前，同分的最近改过的在前；第一篇够格（≥ 3 分）就默认选它，否则默认「随手摘」 */
export function rankNotes(notes: Note[], c: Pick<Clip, 'subject' | 'nodeIds' | 'mistakeId' | 'hint'>): { list: Note[]; best: Note | null } {
  const list = notes
    .filter((n) => n.category !== INBOX_CAT)
    .map((n) => ({ n, s: scoreNote(n, c) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || b.n.updatedAt - a.n.updatedAt);
  return { list: list.map((x) => x.n), best: list[0] && list[0].s >= 3 ? list[0].n : null };
}

export async function inboxNote(subject: NoteSubject): Promise<Note> {
  const got = (await db.notes.where('subject').equals(subject).toArray()).find((n) => n.category === INBOX_CAT);
  if (got) return got;
  const now = Date.now();
  const n: Note = { id: uid(), subject, category: INBOX_CAT, title: `${subject} · 随手摘`, markdown: `# ${subject} · 随手摘\n\n`, status: '已修改', createdAt: now, updatedAt: now };
  await db.notes.put(n);
  return n;
}

export async function createNote(subject: NoteSubject, title: string, category: string, nodeId?: string): Promise<Note> {
  const now = Date.now();
  const n: Note = { id: uid(), subject, category, title, markdown: `# ${title}\n\n`, status: '已修改', nodeId, createdAt: now, updatedAt: now };
  await db.notes.put(n);
  return n;
}

// ---------------- 拼成一块 Markdown ----------------
export function sourceLine(s?: ClipSource): string {
  if (!s) return '';
  const label = s.label.replace(/[[\]]/g, '');
  return s.href ? `[📎 ${label}](${s.href})` : `📎 ${label}`;
}

export function clipBlock(body: string, opts: { title?: string; source?: ClipSource; imageIds?: string[] } = {}): string {
  return [opts.title ? `### ${opts.title.trim()}` : '', body.trim(), ...(opts.imageIds || []).map((id) => `![](img:${id})`), sourceLine(opts.source)].filter(Boolean).join('\n\n');
}

/** 追加到「待整理摘录」下面（没有这个小节就在末尾建一个） */
export function appendToInbox(md: string, block: string): string {
  const base = md.replace(/\s+$/, '');
  if (base.includes(INBOX_HEAD)) return `${base}\n\n${block}\n`;
  return `${base}\n\n${INBOX_HEAD}\n\n${block}\n`;
}

/** 「待整理摘录」里有几条（按出处行 / 小标题数） */
export function inboxCount(md: string): number {
  const i = md.indexOf(INBOX_HEAD);
  if (i < 0) return 0;
  const tail = md.slice(i + INBOX_HEAD.length).trim();
  if (!tail) return 0;
  return Math.max(1, (tail.match(/📎 /g) || []).length);
}

/** 存进去：图片挂到这篇 Note 下，正文追加到待整理摘录 */
export async function saveClip(noteId: string, body: string, c: Pick<Clip, 'title' | 'images' | 'imageIds' | 'source'>): Promise<Note> {
  const n = await db.notes.get(noteId);
  if (!n) throw new Error('这篇 Note 不存在');
  const ids: string[] = [];
  const now = Date.now();
  for (const b of c.images || []) {
    const id = uid();
    await db.images.put({ id, mistakeId: noteId, blob: b, createdAt: now });
    ids.push(id);
  }
  // 已有的图复制一份挂到 Note 下；正文里已经引用的（错题笔记里的图）就地换成新 id，位置不变
  let text = body;
  const inline: string[] = [];
  for (const old of c.imageIds || []) {
    const im = await db.images.get(old);
    if (!im) continue;
    const id = uid();
    await db.images.put({ ...im, id, mistakeId: noteId, createdAt: now });
    if (text.includes(`img:${old})`)) {
      text = text.split(`img:${old})`).join(`img:${id})`);
      inline.push(id);
    } else ids.push(id);
  }
  const markdown = appendToInbox(n.markdown, clipBlock(text, { title: c.title, source: c.source, imageIds: ids }));
  ids.push(...inline);
  const next: Note = { ...n, markdown, images: [...new Set([...(n.images || []), ...ids])], status: '已修改', updatedAt: now };
  await db.notes.put(next);
  return next;
}

// ---------------- 整理摘录：AI 改完以后检查图片、出处一个不能少 ----------------
const IMG = /!\[[^\]]*\]\(img:([\w-]+)\)/g;
const SRC = /\[📎 [^\]]*\]\(#\/[^)]+\)/g;
export function missingAfterTidy(before: string, after: string): string[] {
  const out: string[] = [];
  for (const m of before.matchAll(IMG)) if (!after.includes(`img:${m[1]}`)) out.push(m[0]);
  for (const m of before.matchAll(SRC)) if (!after.includes(m[0])) out.push(m[0]);
  return out;
}
/** AI 整理后的正文；漏掉的图片和出处补在末尾，保证不丢 */
export function mergeTidy(before: string, after: string): string {
  const miss = missingAfterTidy(before, after);
  const body = after.replace(/\s+$/, '').replace(INBOX_HEAD, '').replace(/\s+$/, '');
  return miss.length ? `${body}\n\n## 其他摘录\n\n${miss.join('\n\n')}\n` : `${body}\n`;
}
