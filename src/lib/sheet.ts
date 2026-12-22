/**
 * 整页批改：拍一整页作业（可以再拍答案页），AI 一次找出每道题、判对错、给出位置；
 * 前端按位置把每道题裁出来，学生勾选「错题 / 不会做 / 蒙对 / 好题 / 跳过」，一次性加入。
 * 加入后每道题都是「待复盘」，AI 诊断在后台一道一道补上（和录题页一样）。
 *
 * 草稿（页面照片、每道题的裁图和判断）存在本机，离开页面、iPad 锁屏都不会丢。
 */
import { db } from './db';
import { checkSheet, diagnoseAtEntry } from './ai';
import { applyEntryDiagnosis, deliver, diagnosisImages } from './entryJobs';
import { explainError } from './llm';
import { cropBlob, padBox, type Box } from './imageproc';
import { getImageBlob, newMistake, putImage, saveMistake, uid } from './mistakes';
import type { SheetQuestion, SheetVerdict } from './schema';
import type { Mistake, MistakeSubject, Outcome, SourceKind } from './types';

export const SHEET_KEY = 'sheetDraft';
/** 草稿里的图片挂在这个假的错题 id 下面，加入时再改到真正的错题上 */
export const SHEET_OWNER = 'sheet-draft';

export type SheetChoice = Outcome | '跳过';
export interface SheetItem extends SheetQuestion {
  id: string;
  /** 第几张作业页 */
  page: number;
  /** 这道题的裁图（images 表 id） */
  crop?: string;
  figureIds: string[];
  choice: SheetChoice;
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
  return v === '错' ? '做错' : v === '未作答' ? '不会做' : v === '不确定' ? '做错' : '跳过';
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
  return {
    ...m,
    createdAt: now,
    updatedAt: now,
    source: { ...m.source, kind: d.kind, note: `整页批改 第 ${it.no} 题` },
    outcome: it.choice === '跳过' ? '做错' : it.choice,
    // 结果是学生自己勾的，后台诊断回来不覆盖
    touched: ['outcome'],
    images: { photos: img.photo ? [img.photo] : [], figures: img.figures },
    stem: { markdown: it.stem, options: opts },
    myChoice: mine || undefined,
    myAnswerText: !mine && it.mine.trim() ? it.mine.trim() : undefined,
    answerKey: keyL || keyMd ? { status: '已录入', choice: keyL || undefined, markdown: keyMd } : { status: '稍后补' },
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

/** 换掉一道题的裁图（学生自己重新框） */
export async function replaceCrop(it: SheetItem, blob: Blob): Promise<SheetItem> {
  if (it.crop) await db.images.delete(it.crop);
  return { ...it, crop: await putImage(SHEET_OWNER, blob) };
}

/** 一次性加入：勾了的题变成错题（待复盘），图片转到新错题名下；没勾的图删掉。返回新错题 id */
export async function commitSheet(d: SheetDraft): Promise<string[]> {
  const ids: string[] = [];
  const now = Date.now();
  const chosen = d.items.filter((x) => x.choice !== '跳过');
  for (const [k, it] of chosen.entries()) {
    const m = sheetMistake(it, d, { photo: it.crop, figures: it.figureIds }, now + k);
    for (const im of [it.crop, ...it.figureIds]) if (im) await db.images.update(im, { mistakeId: m.id });
    await saveMistake(m);
    ids.push(m.id);
  }
  await discardSheet();
  diagnoseInBackground(ids);
  return ids;
}

/** 加入后的 AI 诊断：一道一道来，省得同时发很多请求；失败的可以在错题页重新诊断 */
let queue: string[] = [];
let busy = false;
export function diagnoseInBackground(ids: string[]) {
  queue.push(...ids);
  if (busy) return;
  busy = true;
  (async () => {
    try {
      for (let id = queue.shift(); id; id = queue.shift()) {
        const m = await db.mistakes.get(id);
        if (!m || m.diagnosis || m.deletedAt) continue;
        try {
          const r = await diagnoseAtEntry(m, await diagnosisImages(m));
          await deliver(id, (x) => (x.diagnosis ? x : applyEntryDiagnosis(x, r)));
        } catch (e) {
          console.warn('整页批改·诊断失败', id, explainError(e));
        }
      }
    } finally {
      busy = false;
      queue = [];
    }
  })();
}
