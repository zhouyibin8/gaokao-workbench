/**
 * 知识库 = Notes。每道错题一篇「错题 Note」：
 * - id 固定 `mn_错题id`（同一道题不会有两篇，同步、恢复也不会重复）；
 * - 标题就是这道题的核心一句话、知识点就是这道题挂的知识点，都从错题实时读，不用自己填；
 * - 正文是自己写的笔记（原来错题里的「📝 笔记 / 关键步骤」）。
 * 自己新建、不对应错题的 Note 才需要选挂到哪个知识点。
 * 列表按知识结构的专题分组（重点册、创新册讲同一块的放在一起），组里编号 1. 2. 3.
 */
import { db } from './db';
import { removeUnusedEntryCaptures } from './originals';
import { displayPath, knowledgeTree, topicOf, type KNode } from './curriculum/knowledge';
import type { Subject } from './curriculum';
import { plainMath, stemTitle } from './clipBuilders';
import type { Mistake, Note, NoteSubject } from './types';
import { noteImageIds } from './noteImages';

export const MISTAKE_CAT = '错题';
export const mistakeNoteId = (mistakeId: string) => `mn_${mistakeId}`;

/** 错题 Note 的标题优先用章节，缺失时用题目开头 */
export function mistakeTitle(m: Mistake): string {
  const p = placeOf(m.subject,m.nodeIds[0]);
  return (p.detail || (m.nodeIds.length ? p.title : '') || stemTitle(m)).slice(0,32);
}

function blankMistakeNote(m: Mistake, markdown = '', images: string[] = []): Note {
  return { id: mistakeNoteId(m.id), mistakeId: m.id, subject: m.subject as NoteSubject, category: MISTAKE_CAT, title: mistakeTitle(m), markdown, images, status: '已修改', createdAt: m.createdAt, updatedAt: Date.now() };
}

/** 打开 / 写笔记前：没有就建一篇空的 */
export async function ensureMistakeNote(m: Mistake): Promise<Note> {
  const id = mistakeNoteId(m.id);
  return db.transaction('rw', db.notes, async () => {
    const cur = await db.notes.get(id);
    if (cur) return cur;
    const n = blankMistakeNote(m);
    await db.notes.put(n);
    return n;
  });
}

/**
 * 旧数据搬家：错题里的 note → 错题 Note，图片的归属一起改到 Note 上（不然清理错题图片时会被删）。
 * 已经有这篇 Note（比如恢复了旧的同步文件）：Note 是空的就填进去，不一样就接在后面，不丢内容。
 * 一道题一个事务；可以反复调用（打开应用、恢复数据以后都调一次）。
 */
export async function migrateMistakeNotes(): Promise<number> {
  const olds = await db.mistakes.filter((m) => !!m.note).toArray();
  let n = 0;
  for (const m0 of olds) {
    await db.transaction('rw', [db.mistakes, db.notes, db.images], async () => {
      const m = await db.mistakes.get(m0.id);
      if (!m?.note) return;
      const md = m.note.markdown.trim();
      const id = mistakeNoteId(m.id);
      if (md) {
        const cur = await db.notes.get(id);
        const markdown = !cur || !cur.markdown.trim() ? md : cur.markdown.includes(md) ? cur.markdown : `${cur.markdown.trimEnd()}\n\n${md}`;
        const imgs = [...new Set([...(cur?.images || []), ...(m.note.images || [])])];
        await db.notes.put({ ...(cur || blankMistakeNote(m)), markdown, images: imgs, updatedAt: Math.max(m.note.updatedAt || 0, cur?.updatedAt || 0) || Date.now() });
        for (const img of m.note.images || []) await db.images.where('id').equals(img).modify({ mistakeId: id });
        n++;
      }
      const { note: _drop, ...rest } = m;
      void _drop;
      await db.mistakes.put(rest as Mistake);
    });
  }
  return n;
}

/** 彻底删除错题时，它的 Note 和图片一起删 */
export async function deleteMistakeNote(mistakeId: string): Promise<void> {
  const id = mistakeNoteId(mistakeId);
  await db.notes.delete(id);
  await db.images.where('mistakeId').equals(id).delete();
}

// ---------------- 列表：错题 Note + 自己的 Note，按知识点分组 ----------------
export interface KbEntry {
  /** 错题还没写笔记时是一篇「虚拟」Note（点开才建） */
  note: Note;
  m?: Mistake;
  virtual: boolean;
}

/**
 * 某一科（不传就是全部）的知识库条目：
 * - 每道没删的错题，有核心一句话或写过笔记的，一条（已有标题保留）；
 * - 自己的 Note（不对应错题）；
 * - 错题删了（回收站里）的错题 Note 不显示。
 */
export function kbEntries(notes: Note[], mistakes: Mistake[], subject?: NoteSubject): KbEntry[] {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const out: KbEntry[] = [];
  for (const m of mistakes) {
    if (m.deletedAt || m.microOf || (subject && m.subject !== subject)) continue;
    const n = byId.get(mistakeNoteId(m.id));
    if (!m.core?.text.trim() && !n?.markdown.trim() && !n?.images?.length) continue;
    const base = n || blankMistakeNote(m);
    out.push({ note: { ...base, updatedAt:n?.updatedAt ?? m.updatedAt, title: n?.title || mistakeTitle(m), nodeId: m.nodeIds[0] }, m, virtual: !n });
  }
  for (const n of notes) if (!n.mistakeId && (!subject || n.subject === subject)) out.push({ note: n, virtual: false });
  return out;
}
/** 只要「活着」的 Note（复习、首页计数用）：错题在回收站里的不算 */
export function liveNotes(notes: Note[], mistakes: Pick<Mistake, 'id' | 'deletedAt'>[]): Note[] {
  const ok = new Set(mistakes.filter((m) => !m.deletedAt).map((m) => m.id));
  return notes.filter((n) => !n.mistakeId || ok.has(n.mistakeId));
}

/** 专题在知识结构里的顺序 */
function topicIndex(subject: string): Map<string, number> {
  const idx = new Map<string, number>();
  const walk = (k: KNode) => {
    if (k.kind === 'topic') idx.set(k.id, idx.size);
    else if (k.kind === 'group') k.children.forEach(walk);
  };
  try {
    knowledgeTree(subject as Subject).forEach(walk);
  } catch {
    /* 没有知识结构的科目 */
  }
  return idx;
}

export interface KbGroup {
  key: string;
  /** 专题，如「数列」「化学反应速率与化学平衡」；没挂知识点的自己的 Note 按分类 */
  title: string;
  items: { e: KbEntry; detail: string }[];
}
/** 知识点 → 专题分组；detail 是专题下面更细的一层（哪本册 / 哪节课 › 题型），就是条目前面那段「对应章节」 */
export function placeOf(subject: string, nodeId?: string): { key: string; title: string; detail: string } {
  if (!nodeId) return { key: '~', title: '没挂知识点', detail: '' };
  const t = topicOf(nodeId, subject as Subject);
  const p = displayPath(subject as Subject, nodeId);
  if (!t) return { key: p[0] || nodeId, title: p[0] || nodeId, detail: p.slice(1).join(' › ') };
  return { key: t.topic.id, title: [...t.chain.map((c) => c.name), t.topic.name].join(' › '), detail: p.slice(1).join(' › ') };
}
export function kbGroups(entries: KbEntry[], subject: string): KbGroup[] {
  const g = new Map<string, KbGroup>();
  for (const e of entries) {
    let p = placeOf(subject, e.note.nodeId);
    // 自己的 Note 没挂知识点：按分类放（写作素材、随手摘…）
    if (p.key === '~' && !e.m) p = { key: `cat:${e.note.category}`, title: e.note.category, detail: '' };
    const cur = g.get(p.key) || { key: p.key, title: p.title, items: [] };
    cur.items.push({ e, detail: p.detail });
    g.set(p.key, cur);
  }
  const idx = topicIndex(subject);
  const rank = (k: string) => idx.get(k) ?? (k.startsWith('cat:') ? 2e9 : k === '~' ? 3e9 : 1e9);
  for (const x of g.values()) {
    // 组里：自己的归纳 Note 在前，错题按录入先后（编号稳定，新题排在后面）
    x.items.sort((a, b) => Number(!!a.e.m) - Number(!!b.e.m) || a.e.note.createdAt - b.e.note.createdAt);
  }
  return [...g.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.title.localeCompare(b.title, 'zh'));
}

/** 删掉这篇 Note 不再引用的图片 */
export async function pruneNoteImages(id: string) {
  const n = await db.notes.get(id);
  if (!n) return;
  const used = new Set([...noteImageIds(n.markdown), ...(n.scratchImages || [])]);
  const all = await db.images.where('mistakeId').equals(id).primaryKeys();
  const unused = all.filter((k) => !used.has(k));
  // 图删了，它的遮挡框和识别文字也删
  const keep = <T,>(r?: Record<string, T>) => (r ? Object.fromEntries(Object.entries(r).filter(([k]) => used.has(k))) : r);
  const masks = keep(n.masks);
  const imageText = keep(n.imageText);
  if (Object.keys(masks || {}).length !== Object.keys(n.masks || {}).length || Object.keys(imageText || {}).length !== Object.keys(n.imageText || {}).length) await db.notes.update(id, { masks, imageText });
  await removeUnusedEntryCaptures(id, unused);
}

/** 列表里笔记的一行预览：去掉图片、原截图 / 出处链接、Markdown 符号，公式换成能读的样子 */
export function previewText(md: string): string {
  return plainMath(
    md
      .replace(/^#\s+.*$/m, '') // 自己的 Note 第一行是标题，不重复
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]\(#(?:orig:|\/)[^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^[\s|:-]+$/gm, ' ') // 表格分隔行
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
      .replace(/^>\s?/gm, '')
      .replace(/\$\$?([^$]+?)\$\$?/g, '$1')
      .replace(/==|\*\*|__|`/g, '')
      .replace(/\|/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}
