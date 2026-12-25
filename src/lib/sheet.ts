import { completeEntryImages } from './originals';
/**
 * 整页批改：拍一整页作业（可以再拍答案页），AI 一次找出每道题、判对错、给出位置；
 * 前端按位置把每道题裁出来。做错、没写、AI 拿不准的题先自动出讲解（可以追问），学生看完再决定：
 * 加进错题本（错题 / 不会做 / 蒙对 / 好题）还是「看懂了，不用加」；没决定的（待定）不加入。
 * 核对后逐题录入，保留已有讲解与原批改页。
 *
 * 草稿（页面照片、每道题的裁图和判断）存在本机，离开页面、iPad 锁屏都不会丢。
 */
import { clipBlock, saveClip } from './clip';
import { ensureMistakeNote, mistakeNoteId } from './kb';
import { db } from './db';
import { checkSheet } from './ai';
import { cropBlob, padBox, type Box } from './imageproc';
import { getImageBlob, newMistake, putImage, uid } from './mistakes';
import type { SheetQuestion, SheetVerdict } from './schema';
import type { Mistake, MistakeSubject, Outcome, SourceKind } from './types';

export const SHEET_KEY = 'sheetDraft';
/** 草稿里的图片挂在这个假的错题 id 下面，加入时再改到真正的错题上 */
export const SHEET_OWNER = 'sheet-draft';

/** 待定：还没决定（做错 / 没写 / 拿不准的题一开始都是待定，先看讲解再决定） */
export type SheetChoice = Outcome | '跳过' | '待定';
export interface SheetItem extends SheetQuestion {
  id: string;
  /** 第几张作业页 */
  page: number;
  /** 这道题的裁图（images 表 id） */
  crop?: string;
  figureIds: string[];
  choice: SheetChoice;
  understanding?: Mistake['understanding'];
  /** AI 讲解（答案 / 思路 / 解析 / 你错在哪） */
  explain?: string;
  /** 「你错在哪」在照片上的位置（0–1000，相对 crop）：讲解回来时一起给，在题目照片上圈出来 */
  highlight?: [number, number, number, number] | null;
  explainErr?: string;
  /** 追问 */
  chat?: { q: string; a: string }[];
}
export interface SheetPageState {
  image: string;
  state: '排队' | '批改中' | '好了' | '失败';
  error?: string;
}
export interface SheetDraft {
  subject: MistakeSubject;
  kind: SourceKind;
  pages: SheetPageState[];
  keys: string[];
  items: SheetItem[];
}

export function defaultChoice(v: SheetVerdict): SheetChoice {
  return v === '对' ? '跳过' : '待定';
}

/** 需要先讲解的题：做错、没写、AI 拿不准 */
export const needsExplain = (it: Pick<SheetItem, 'verdict'>) => it.verdict !== '对';
/** 会被加入错题本的题 */
export const willAdd = (it: Pick<SheetItem, 'choice'>) => it.choice !== '跳过' && it.choice !== '待定';

/** 讲解和追问合成一段 Markdown，加入错题本时存下来 */
export function explainMarkdown(it: Pick<SheetItem, 'explain' | 'chat'>): string | undefined {
  if (!it.explain && !it.chat?.length) return undefined;
  return [...new Set([it.explain, ...(it.chat || []).map((t) => `**我问：** ${t.q}\n\n**AI 回复：** ${t.a}`)].filter(Boolean))].join('\n\n---\n\n');
}

export async function loadSheet(): Promise<SheetDraft | null> {
  return ((await db.kv.get(SHEET_KEY))?.value as SheetDraft | undefined) || null;
}
export async function saveSheet(d: SheetDraft | null): Promise<void> {
  if (d) await db.kv.put({ key: SHEET_KEY, value: d });
  else await db.kv.delete(SHEET_KEY);
}
export async function discardSheet(): Promise<void> {
  await db.images.where('mistakeId').equals(SHEET_OWNER).delete();
  await saveSheet(null);
}

/** 选择题的字母答案（"B"、"A C"、"a,c" → ["A","C"]）；不是字母就是 null */
export function letterAnswer(ans: string, optionCount: number): string[] | null {
  const t = ans.replace(/[\s,，、和]/g, '').toUpperCase();
  if (!optionCount || !/^[A-H]{1,8}$/.test(t)) return null;
  const l = [...new Set(t)].sort();
  return l.every((x) => x.charCodeAt(0) - 65 < optionCount) ? l : null;
}

/** 一道题 → 错题记录（图片 id 由调用方给） */
export function sheetMistake(
  it: SheetItem,
  d: Pick<SheetDraft, 'subject' | 'kind'>,
  img: { photo?: string; figures: string[] },
  now = Date.now(),
): Mistake {
  const m = newMistake(d.subject);
  const opts = it.options.length ? it.options : undefined;
  const mine = letterAnswer(it.mine, it.options.length);
  const keyL = it.keySource === '答案页' ? letterAnswer(it.answer, it.options.length) : null;
  const keyMd = it.keySource === '答案页' && !keyL && it.answer.trim() ? `答案：${it.answer.trim()}` : undefined;
  const review = explainMarkdown(it);
  const aiReview = review && '**AI 讲解与追问（待核对；如与参考答案不一致，以核实为准）**\n\n' + review;
  const answerText = [keyMd, it.keySource !== '答案页' && it.answer.trim() ? 'AI 推算答案（未核对）：' + it.answer : '', aiReview].filter(Boolean).join('\n\n');
  return {
    ...m,
    createdAt: now,
    updatedAt: now,
    source: { ...m.source, kind: d.kind, note: `整页批改 第 ${it.no} 题` },
    outcome: willAdd(it) ? (it.choice as Outcome) : it.verdict === '对' ? '好题' : it.verdict === '未作答' ? '不会做' : '做错',
    // 结果是学生自己勾的，后台诊断回来不覆盖
    touched: ['outcome'],
    images: { photos: img.photo ? [img.photo] : [], figures: img.figures },
    stem: { markdown: it.stem, options: opts },
    myChoice: mine || undefined,
    myAnswerText: !mine && it.mine.trim() ? it.mine.trim() : undefined,
    answerKey: keyL || keyMd || aiReview ? { status: '已录入', choice: keyL || undefined, markdown: answerText || undefined } : { status: '稍后补', markdown: answerText || undefined },
    sheetExplain: explainMarkdown(it),
    understanding: it.understanding,
  };
}

/** 批改一页：AI 判完后把每道题和题里的图裁出来存好 */
export async function gradePage(d: SheetDraft, pageIdx: number, signal?: AbortSignal): Promise<SheetItem[]> {
  const page = await getImageBlob(d.pages[pageIdx].image);
  if (!page) throw new Error('照片不见了');
  const keys = (await Promise.all(d.keys.map(getImageBlob))).filter((b): b is Blob => !!b);
  const qs = await checkSheet(d.subject, page, keys, signal);
  const out: SheetItem[] = [];
  for (const q of qs) {
    const crop = await putImage(SHEET_OWNER, q.box ? await cropBlob(page, padBox(q.box as Box, 8)) : page);
    const figureIds: string[] = [];
    for (const f of q.figures) figureIds.push(await putImage(SHEET_OWNER, await cropBlob(page, padBox(f as Box, 6), { figure: true, minEdge: 600 })));
    out.push({ ...q, id: uid(), page: pageIdx, crop, figureIds, choice: defaultChoice(q.verdict) });
  }
  return out;
}

/** 换掉一道题的裁图（学生自己重新框）。框变了，原来的「错在哪」位置就对不上了，一起清掉 */
export async function replaceCrop(it: SheetItem, blob: Blob): Promise<SheetItem> {
  if (it.crop) await db.images.delete(it.crop);
  return { ...it, crop: await putImage(SHEET_OWNER, blob), highlight: null };
}

export const sheetEntryId = (id: string) => 'sheet-' + id;

export async function prepareSheetEntry(itemId: string) {
  const sheet = await loadSheet();
  const item = sheet?.items.find(it => it.id === itemId);
  const id = sheetEntryId(itemId);
  if (!sheet || !item || await db.mistakes.get(id)) return null;
  return db.transaction('rw', db.images, async () => {
    async function copy(old?: string) {
      if (!old) return undefined;
      const image = await db.images.get(old);
      if (!image) return undefined;
      const imageId = id + '-' + old;
      await db.images.put({ ...image, id: imageId, mistakeId: id });
      return imageId;
    }
    const photo = await copy(item.crop) || await copy(sheet.pages[item.page]?.image);
    const figures = (await Promise.all(item.figureIds.map(copy))).filter((x): x is string => !!x);
    const mistake = { ...sheetMistake(item, sheet, { photo, figures }), id };
    if (mistake.answerKey.status === '已录入') {
      mistake.answerKey.origin = item.keySource === '答案页' ? '照片转写' : 'AI 推算';
      mistake.answerKey.confirmed = false;
    }
    if (item.answer.trim() && item.keySource !== '答案页') {
      mistake.sheetExplain = ['AI 推算答案（未核对）：' + item.answer, mistake.sheetExplain].filter(Boolean).join('\n\n');
    }
    return mistake;
  });
}

export async function saveSheetExplanation(sheet: SheetDraft, item: SheetItem, body: string, onlyNotes = false) {
  if (!body.trim()) throw Error('请输入要保存的解析');
  const id = sheetEntryId(item.id);
  return db.transaction('rw', db.notes, db.mistakes, db.images, async () => {
    const standalone = 'note-' + id;
    const mistake = onlyNotes ? undefined : await db.mistakes.get(id);
    const existing = await db.notes.get(standalone);
    const title = '整页批改 · 第 ' + item.no + ' 题解析';
    const linked = mistake && !mistake.deletedAt;
    const note = linked ? await ensureMistakeNote(mistake) : existing || {
      id: standalone, subject: sheet.subject, title, category: '方法与模型', markdown: '',
      status: '已修改' as const, createdAt: Date.now(), updatedAt: Date.now(),
    };
    const block = clipBlock(body.trim(), { title });
    if (note.markdown.includes(block)) return note;
    if (!existing && !linked) await db.notes.add(note);
    return saveClip(note.id, body.trim(), { title });
  });
}

// Promote the per-question standalone note together with the new mistake.
export async function promoteSheetNote(mistake: Mistake) {
  const old = await db.notes.get('note-' + mistake.id);
  const id = mistakeNoteId(mistake.id);
  if (!old || await db.notes.get(id)) return;
  await db.notes.add({ ...old, id, mistakeId: mistake.id });
  await db.images.where('mistakeId').equals(old.id).modify({ mistakeId: id });
  await db.notes.delete(old.id);
}

/** A new question can keep its own copy. The batch's shared photo stays owned by the batch. */
export async function retainSheetOriginal(itemId: string, entry: Mistake, keep: boolean): Promise<Mistake> {
  const sheetForCheck = await loadSheet();
  const itemForCheck = sheetForCheck?.items.find(row => row.id === itemId);
  if (!keep && itemForCheck?.stem.trim() && completeEntryImages(entry) &&
      entry.images.photos.length === 1 && !entry.images.originals?.length && !entry.images.stem &&
      (itemForCheck.verdict === '未作答' || !!itemForCheck.mine.trim()) &&
      (entry.stem.options?.length || entry.images.mine || itemForCheck.verdict === '未作答') &&
      (!itemForCheck.figures.length || entry.images.figures.length >= itemForCheck.figures.length)) {
    return { ...entry, images: { ...entry.images, photos: [] } };
  }
  const sheet = await loadSheet();
  const item = sheet?.items.find(row => row.id === itemId);
  const page = item && sheet?.pages[item.page];
  const image = page && await db.images.get(page.image);
  if (!image) return entry;
  const id = entry.id + '-' + image.id;
  if (entry.images.photos.includes(id)) return entry;
  await db.images.put({ ...image, id, mistakeId: entry.id });
  const photos = entry.images.photos;
  return { ...entry, images: { ...entry.images, photos: photos.length ? photos : [id],
    originals: photos.length ? [id, ...photos.slice(1)] : [id] } };
}
