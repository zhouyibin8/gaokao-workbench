/** 「变式待做」：家长后台发来的变式题（学生主动做、复习时做） */
import { db } from './db';
import type { Mistake, Variant } from './types';

/** 家长后台发来、还没做的变式（「变式待做」） */
export function parentVariants(ms: Mistake[]): { m: Mistake; v: Variant }[] {
  return ms.filter((m) => !m.deletedAt).flatMap((m) => m.variants.filter((v) => v.pid && v.source && v.source !== 'AI').map((v) => ({ m, v })));
}
/** 记一道变式做完了。做错了：原题放进今天的复习 */
export async function markVariantDone(mistakeId: string, pid: string, correct: boolean | null, requeue = true): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.mistakes, async () => {
    const m = await db.mistakes.get(mistakeId);
    if (!m) return;
    const variants = m.variants.map((v) => (v.pid === pid ? (correct === null ? { ...v, doneAt: undefined, doneCorrect: undefined } : { ...v, doneAt: now, doneCorrect: correct }) : v));
    const due = requeue && correct === false && m.status !== '待复盘' ? { srs: { ...m.srs, nextReviewAt: Math.min(m.srs.nextReviewAt, now) } } : {};
    await db.mistakes.put({ ...m, ...due, variants, updatedAt: now });
  });
}
