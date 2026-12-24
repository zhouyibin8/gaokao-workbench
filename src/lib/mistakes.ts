import { topicKey } from './curriculum/knowledge';
import { isParentDevice } from './device';
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { db } from './db';
import type { Mistake, MistakeSubject, StoredImage } from './types';

export function uid(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function newMistake(subject: MistakeSubject): Mistake {
  const now = Date.now();
  return {
    id: uid(),
    subject,
    createdAt: now,
    updatedAt: now,
    source: { kind: '作业', date: today() },
    outcome: '做错',
    images: { photos: [], figures: [] },
    stem: { markdown: '' },
    answerKey: { status: '稍后补' },
    nodeIds: [],
    hintLevelViewed: 0,
    corrected:false,
    status: '待复盘',
    srs: { step: 0, nextReviewAt: 0, consecutiveCorrect: 0 },
    reviews: [],
    variants: [],
  };
}

export async function putImage(mistakeId: string, blob: Blob): Promise<string> {
  const id = uid();
  await db.images.put({ id, mistakeId, blob, createdAt: Date.now() });
  return id;
}

export async function saveMistake(m: Mistake): Promise<void> {
  await db.mistakes.put({ ...m, updatedAt: Date.now() });
}

export async function patchMistake(id: string, fn: (m: Mistake) => Mistake): Promise<Mistake | undefined> {
  return db.transaction('rw', db.mistakes, async () => {
    const cur = await db.mistakes.get(id);
    if (!cur) return undefined;
    const next = { ...fn(cur), updatedAt: Date.now() };
    await db.mistakes.put(next);
    return next;
  });
}

export async function deleteMistake(id: string): Promise<void> {
  await db.transaction('rw', db.mistakes, db.images, db.notes, async () => {
    await db.mistakes.delete(id);
    await db.images.where('mistakeId').equals(id).delete();
    // 这道题的错题 Note（id 见 lib/kb.ts）和它的图一起删
    await db.notes.delete(`mn_${id}`);
    await db.images.where('mistakeId').equals(`mn_${id}`).delete();
  });
}

/** 这道题拆出来的所有小卡片（流程微卡片、语法填空卡）的 id：删除 / 恢复原题时一起处理 */
export function microIds(m: Pick<Mistake, 'flowCards' | 'gramCards'>): string[] {
  return [...(m.flowCards || []), ...(m.gramCards || [])].map((c) => c.cardId).filter(Boolean) as string[];
}

// ---------------- 回收站（30 天） ----------------
export const TRASH_DAYS = 30;
/** 软删除：放进回收站，30 天内可以恢复 */
export async function softDeleteMistake(id: string): Promise<void> {
  const at = Date.now();
  const m = await db.mistakes.get(id);
  await db.mistakes.update(id, { deletedAt: at });
  // 流程题拆出的微卡片跟着进回收站（时间相同，恢复时一起恢复）
  for (const id of microIds(m || {})) await db.mistakes.where('id').equals(id).modify((x) => { if (!x.deletedAt) x.deletedAt = at; });
}
export async function restoreMistake(id: string): Promise<void> {
  const m = await db.mistakes.get(id);
  if (!m) return;
  const { deletedAt: d, ...rest } = m;
  await db.mistakes.put(rest as Mistake);
  for (const id of microIds(m)) {
    const k = await db.mistakes.get(id);
    if (k && k.deletedAt === d) {
      const { deletedAt: _k, ...r2 } = k;
      void _k;
      await db.mistakes.put(r2 as Mistake);
    }
  }
}
/** 彻底删除回收站里超过 30 天的题（打开应用时调用） */
export async function purgeTrash(now = Date.now()): Promise<number> {
  const old = (await db.mistakes.toArray()).filter((m) => m.deletedAt && now - m.deletedAt > TRASH_DAYS * 24 * 3600 * 1000);
  for (const m of old) await deleteMistake(m.id);
  return old.length;
}
/** 没删除的错题 */
export const alive = <T extends { deletedAt?: number }>(m: T) => !m.deletedAt;

/** 删掉录题草稿里没用上的图片 */
export async function pruneImages(m: Mistake): Promise<void> {
  const used = new Set([...m.images.photos, ...(m.images.originals || []), ...m.images.figures, m.images.stem, m.images.mine, m.images.key, ...(m.reviews || []).map((r) => r.workImage), ...(m.note?.images || []), m.core?.sketch, m.experiment?.modelSketch].filter(Boolean) as string[]);
  const all = await db.images.where('mistakeId').equals(m.id).primaryKeys();
  const unused = all.filter((k) => !used.has(k));
  if (unused.length) await db.images.bulkDelete(unused);
}

export function useLive<T>(fn: () => Promise<T> | T, deps: unknown[]): T | undefined {
  const [v, setV] = useState<T>();
  useEffect(() => {
    const sub = liveQuery(fn).subscribe({ next: setV, error: (e) => console.error(e) });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return v;
}

/** 图片 Blob → 对象 URL（组件卸载时释放） */
export function useImageURL(id: string | undefined): string | undefined {
  const img = useLive<StoredImage | undefined>(() => (id ? db.images.get(id) : undefined), [id]);
  const [url, setUrl] = useState<string>();
  // 家长后台的设备上本机没有图：从私有仓库下载（下完存进本机，上面的 liveQuery 自动刷新）
  useEffect(() => {
    if (!id || !isParentDevice()) return;
    db.images.get(id).then((x) => {
      if (!x) import('./imageSync').then((m) => m.fetchRemoteImage(id));
    });
  }, [id]);
  useEffect(() => {
    if (!img) return setUrl(undefined);
    const u = URL.createObjectURL(img.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [img]);
  return url;
}

export async function getImageBlob(id: string): Promise<Blob | undefined> {
  return (await db.images.get(id))?.blob;
}

/**
 * 「同类题」验证：错题库里同一知识点的另一道题（同节点优先，其次同一上级节点）。
 * 要有题干和答案；不要好题以外的空题、不要回收站里的、不要已经试过的。
 */
export async function findPeer(m: Mistake, exclude: string[] = []): Promise<Mistake | null> {
  if (!m.nodeIds.length) return null;
  const parents = new Set(m.nodeIds.map((id) => id.split('.').slice(0, -1).join('.')).filter((p) => p.split('.').length >= 3));
  // 同一专题（如重点册和创新册的数列、不同学期讲的化学平衡）也算同类
  const topics = new Set(m.nodeIds.map(topicKey).filter((k) => k.startsWith('tp:')));
  const all = await db.mistakes.where('subject').equals(m.subject).toArray();
  const scored = all
    .filter((x) => x.id !== m.id && !x.deletedAt && !exclude.includes(x.id) && x.stem.markdown.trim() && (x.answerKey.status === '已录入' || x.diagnosis))
    .map((x) => {
      const exact = x.nodeIds.some((id) => m.nodeIds.includes(id));
      const near = !exact && x.nodeIds.some((id) => parents.has(id.split('.').slice(0, -1).join('.')) || parents.has(id) || topics.has(topicKey(id)));
      const last = x.reviews.length ? x.reviews[x.reviews.length - 1].at : 0;
      return { x, score: exact ? 2 : near ? 1 : 0, last };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.last - b.last);
  return scored[0]?.x || null;
}
