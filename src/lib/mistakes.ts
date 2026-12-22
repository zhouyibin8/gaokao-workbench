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
  await db.transaction('rw', db.mistakes, db.images, async () => {
    await db.mistakes.delete(id);
    await db.images.where('mistakeId').equals(id).delete();
  });
}

// ---------------- 回收站（30 天） ----------------
export const TRASH_DAYS = 30;
/** 软删除：放进回收站，30 天内可以恢复 */
export async function softDeleteMistake(id: string): Promise<void> {
  await db.mistakes.update(id, { deletedAt: Date.now() });
}
export async function restoreMistake(id: string): Promise<void> {
  const m = await db.mistakes.get(id);
  if (!m) return;
  const { deletedAt: _d, ...rest } = m;
  void _d;
  await db.mistakes.put(rest as Mistake);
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
  const used = new Set([...m.images.photos, ...(m.images.originals || []), ...m.images.figures, m.images.stem, m.images.mine, m.images.key, ...(m.reviews || []).map((r) => r.workImage)].filter(Boolean) as string[]);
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
