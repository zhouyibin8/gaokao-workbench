import { getNoteVariants } from './noteVariants';
import { letterAnswer } from './sheet';
/** 「变式待做」：家长后台发来的变式题（学生主动做、复习时做） */
import { db } from './db';
import { mistakeTitle } from './kb';
import { newMistake, putImage, today } from './mistakes';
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
    const variants = m.variants.map((v) =>
      v.pid === pid ? (correct === null ? { ...v, doneAt: undefined, doneCorrect: undefined, work: undefined, workText: undefined, myChoice: undefined, aiCheck: undefined, filed: undefined } : { ...v, doneAt: now, doneCorrect: correct }) : v,
    );
    const due = requeue && correct === false && m.status !== '待复盘' ? { srs: { ...m.srs, nextReviewAt: Math.min(m.srs.nextReviewAt, now) } } : {};
    await db.mistakes.put({ ...m, ...due, variants, updatedAt: now });
  });
}

/** 改一道变式上的字段（作答、AI 判卷…） */
export async function patchVariant(mistakeId: string, pid: string, patch: Partial<Variant>): Promise<void> {
  await db.transaction('rw', db.mistakes, async () => {
    const m = await db.mistakes.get(mistakeId);
    if (!m) return;
    await db.mistakes.put({ ...m, variants: m.variants.map((v) => (v.pid === pid ? { ...v, ...patch } : v)), updatedAt: Date.now() });
  });
}

/** 交作答：图存进原题名下 */
export async function submitVariantWork(mistakeId: string, pid: string, blobs: Blob[], myChoice?: string[]): Promise<string[]> {
  const work: string[] = [];
  for (const b of blobs) work.push(await putImage(mistakeId, b));
  await patchVariant(mistakeId, pid, { work, workText: undefined, myChoice: myChoice?.length ? myChoice : undefined });
  return work;
}

/** 原题放进今天的复习 */
export async function requeueOriginal(mistakeId: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.mistakes, async () => {
    const m = await db.mistakes.get(mistakeId);
    if (!m || m.status === '待复盘') return;
    await db.mistakes.put({ ...m, srs: { ...m.srs, nextReviewAt: Math.min(m.srs.nextReviewAt, now) }, updatedAt: now });
  });
}

/**
 * 变式做错了，错因可能和原题不一样：另记成一道新错题（待复盘），题目、答案、她的作答都带上。
 * 图复制一份挂在新错题名下（原题删了也不影响）。返回新错题 id
 */
export async function spawnFromVariant(mistakeId: string, pid: string): Promise<string | undefined> {
  const m = await db.mistakes.get(mistakeId);
  const v = m?.variants.find((x) => x.pid === pid);
  if (!m || !v) return;
  if (v.spawned && (await db.mistakes.get(v.spawned))) return v.spawned;
  const n = newMistake(m.subject);
  const copy = async (ids: string[] = []) => {
    const out: string[] = [];
    for (const r of await db.images.bulkGet(ids)) if (r) out.push(await putImage(n.id, r.blob));
    return out;
  };
  const work = await copy(v.work);
  const letters = v.options?.length && /^[A-H]+$/.test(v.answer.replace(/[\s,，、]/g, '')) ? [...v.answer.replace(/[\s,，、]/g, '')].sort() : undefined;
  const next: Mistake = {
    ...n,
    source: { kind: m.source.kind, date: today(), note: `变式题（原题：${mistakeTitle(m).slice(0, 40)}）` },
    stem: { markdown: v.stem, options: v.options?.length ? v.options : undefined },
    images: { photos: [], figures: await copy(v.figures), mine: work[0] },
    myChoice: v.myChoice, myAnswerText: v.workText,
    answerKey: { choice: letters, markdown: [`答案：${v.answer}`, v.solution].filter(Boolean).join('\n\n'), status: '已录入' },
    nodeIds: m.nodeIds,
    questionTypeId: m.questionTypeId,
    difficulty: m.difficulty,
    track: m.track,
    fromVariant: { mistakeId, pid },
  };
  await db.mistakes.put(next);
  await patchVariant(mistakeId, pid, { spawned: next.id });
  return next.id;
}

/** Shared-entry draft. Stable id also makes retries and old links safe. */
export async function prepareVariantEntry(pid: string): Promise<Mistake | null> {
  const matches = parentVariants(await db.mistakes.toArray());
  const legacy = matches.find(x => x.v.pid === pid);
  const combined = (await getNoteVariants()).find(v => v.pid === pid);
  const variant = legacy?.v || combined;
  const subject = legacy?.m.subject || combined?.subject;
  if (!variant?.doneAt || variant.doneCorrect !== false || !subject ||
      !['数学', '物理', '化学', '生物', '英语', '语文'].includes(subject)) return null;
  const id = 'variant-' + pid;
  if (await db.mistakes.get(id) || (legacy?.v.spawned && await db.mistakes.get(legacy.v.spawned))) return null;
  return db.transaction('rw', db.images, async () => {
    const copy = async (old: string) => {
      const image = await db.images.get(old);
      if (!image) return old;
      const next = id + '-' + old;
      await db.images.put({ ...image, id: next, mistakeId: id });
      return next;
    };
    const n = newMistake(subject as Mistake['subject']);
    const turns = (variant.tutoring || []).map(t => '**AI 追问（待核对） · ' + t.question + '**\n\n' + t.text);
    return {
      ...n, id, outcome: '做错', source: { ...n.source, note: '家长变式 · ' + pid },
      stem: { markdown: variant.stem, options: variant.options },
      images: { photos: [], figures: await Promise.all((variant.figures || []).map(copy)), mine: variant.work?.[0] ? await copy(variant.work[0]) : undefined },
      myChoice: variant.myChoice, myAnswerText: variant.workText,
      answerKey: { status: '已录入', choice: letterAnswer(variant.answer, variant.options?.length || 0) || undefined,
        markdown: ['答案：' + variant.answer, variant.solution, ...new Set(turns)].filter(Boolean).join('\n\n'),
        confirmed: false },
      fromVariant: { mistakeId: legacy?.m.id, pid, sources: combined?.sources },
    };
  });
}
