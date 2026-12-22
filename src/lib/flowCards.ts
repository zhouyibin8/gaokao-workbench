/**
 * 化学流程题微卡片：每张卡存成一道「微卡片」错题（microOf = 原题 id），按背诵方式复习。
 * 不复盘、不出变式；原题删掉时一起进回收站。
 */
import { db } from './db';
import { newMistake, patchMistake } from './mistakes';
import { afterReflection } from './srs';
import { intervalsFor, loadSettings } from './settings';
import type { FlowCard, Mistake } from './types';

export function microStem(c: FlowCard): string {
  return `**工艺流程 · 微卡片**\n\n${c.cond.trim()}\n\n这一步的**目的**是什么？${c.eq?.trim() ? '写出对应的方程式。' : ''}`;
}
export function microAnswer(c: FlowCard): string {
  return `目的：${c.purpose.trim()}${c.eq?.trim() ? `\n\n方程式：${c.eq.trim()}` : ''}`;
}

/** 把卡片同步成微卡片错题：新的建、改过的更新、删掉的进回收站。返回同步后的卡片（带 cardId） */
export async function syncFlowCards(parent: Mistake, cards: FlowCard[], now = Date.now()): Promise<FlowCard[]> {
  const s = await loadSettings();
  const keep = cards.filter((c) => c.cond.trim() && c.purpose.trim());
  const out: FlowCard[] = [];
  for (const c of keep) {
    const stem = microStem(c);
    const answer = microAnswer(c);
    const cur = c.cardId ? await db.mistakes.get(c.cardId) : undefined;
    if (cur && !cur.deletedAt) {
      if (cur.stem.markdown !== stem || cur.answerKey.markdown !== answer) await patchMistake(cur.id, (x) => ({ ...x, stem: { markdown: stem }, answerKey: { status: '已录入', markdown: answer } }));
      out.push(c);
      continue;
    }
    const m = newMistake('化学');
    await db.mistakes.put({
      ...m,
      createdAt: now,
      updatedAt: now,
      source: parent.source,
      nodeIds: parent.nodeIds,
      questionTypeId: parent.questionTypeId,
      stem: { markdown: stem },
      answerKey: { status: '已录入', markdown: answer },
      microOf: parent.id,
      track: '背诵',
      ...afterReflection(now, intervalsFor(s, '背诵')),
    });
    out.push({ ...c, cardId: m.id });
  }
  const live = new Set(out.map((c) => c.cardId));
  const gone = (parent.flowCards || []).filter((c) => c.cardId && !live.has(c.cardId)).map((c) => c.cardId!);
  for (const id of gone) await patchMistake(id, (x) => ({ ...x, deletedAt: now }));
  await patchMistake(parent.id, (x) => ({ ...x, flowCards: out.length ? out : undefined }));
  return out;
}
