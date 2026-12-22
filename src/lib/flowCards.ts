/**
 * 拆出来的小卡片（化学流程微卡片、英语语法填空卡）：每张卡存成一道错题（microOf = 原题 id），按背诵方式复习。
 * 不复盘、不出变式；原题删掉时一起进回收站。
 */
import { db } from './db';
import { newMistake, patchMistake } from './mistakes';
import { afterReflection } from './srs';
import { intervalsFor, loadSettings } from './settings';
import type { FlowCard, GramCard, Mistake } from './types';

export function microStem(c: FlowCard): string {
  return `**工艺流程 · 微卡片**\n\n${c.cond.trim()}\n\n这一步的**目的**是什么？${c.eq?.trim() ? '写出对应的方程式。' : ''}`;
}
export function microAnswer(c: FlowCard): string {
  return `目的：${c.purpose.trim()}${c.eq?.trim() ? `\n\n方程式：${c.eq.trim()}` : ''}`;
}

/** 拆出来的小卡片（流程微卡片、语法填空卡）共用的同步：新的建、改过的更新、删掉的进回收站 */
interface MicroSpec<C extends { cardId?: string }> {
  field: 'flowCards' | 'gramCards';
  valid: (c: C) => boolean;
  stem: (c: C) => string;
  answer: (c: C) => string;
}
async function syncMicro<C extends { cardId?: string }>(parent: Mistake, cards: C[], spec: MicroSpec<C>, now: number): Promise<C[]> {
  const s = await loadSettings();
  const out: C[] = [];
  for (const c of cards.filter(spec.valid)) {
    const stem = spec.stem(c);
    const answer = spec.answer(c);
    const cur = c.cardId ? await db.mistakes.get(c.cardId) : undefined;
    if (cur && !cur.deletedAt) {
      if (cur.stem.markdown !== stem || cur.answerKey.markdown !== answer) await patchMistake(cur.id, (x) => ({ ...x, stem: { markdown: stem }, answerKey: { status: '已录入', markdown: answer } }));
      out.push(c);
      continue;
    }
    const m = newMistake(parent.subject);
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
      // 语文 / 英语默认轻量模式（错题归档不复习），拆出来的卡要单独进每日复习
      inReview: true,
      ...afterReflection(now, intervalsFor(s, '背诵')),
    });
    out.push({ ...c, cardId: m.id });
  }
  const live = new Set(out.map((c) => c.cardId));
  const old = (parent[spec.field] || []) as { cardId?: string }[];
  for (const c of old) if (c.cardId && !live.has(c.cardId)) await patchMistake(c.cardId, (x) => ({ ...x, deletedAt: now }));
  await patchMistake(parent.id, (x) => ({ ...x, [spec.field]: out.length ? out : undefined }));
  return out;
}

/** 化学流程微卡片 */
export function syncFlowCards(parent: Mistake, cards: FlowCard[], now = Date.now()): Promise<FlowCard[]> {
  return syncMicro(parent, cards, { field: 'flowCards', valid: (c) => !!c.cond.trim() && !!c.purpose.trim(), stem: microStem, answer: microAnswer }, now);
}

/** 英语语法填空卡：句子里的空用 ___ 标，提示词放在空后面的括号里，像「______ (vary)」 */
export function gramStem(c: GramCard): string {
  const blank = '\\_'.repeat(6);
  const hint = c.hint?.trim() ? ` (${c.hint.trim()})` : '';
  const s = /_{2,}/.test(c.sentence) ? c.sentence.replace(/_{2,}/, `${blank}${hint}`) : `${c.sentence.trim()} ${blank}${hint}`;
  return `**语法填空**\n\n${s}`;
}
export function gramAnswer(c: GramCard): string {
  return `${c.answer.trim()}${c.rule?.trim() ? `\n\n规则：${c.rule.trim()}` : ''}`;
}
export function syncGramCards(parent: Mistake, cards: GramCard[], now = Date.now()): Promise<GramCard[]> {
  return syncMicro(parent, cards, { field: 'gramCards', valid: (c) => !!c.sentence.trim() && !!c.answer.trim(), stem: gramStem, answer: gramAnswer }, now);
}
