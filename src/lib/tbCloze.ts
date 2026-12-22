/**
 * 课本划线 → 挖空卡：在课本原文里选中一个关键词，连同它所在的那句话做成一张填空卡，进背诵复习。
 * 卡片和其它错题一样存在本机（开了自动同步的话，只同步到私有仓库；课本本身不同步）。
 */
import { db } from './db';
import { newMistake } from './mistakes';
import { afterReflection } from './srs';
import { intervalsFor, loadSettings } from './settings';
import type { MistakeSubject } from './types';

const BLANK = '\\_'.repeat(6);

/** 选中位置所在的句子（中文按 。！？；，英文按 . ! ?），选中的词挖成空 */
export function clozeFromSelection(para: string, start: number, end: number): { sentence: string; stem: string; answer: string } | null {
  const answer = para.slice(start, end).trim();
  if (!answer || answer.length > 40 || /\n/.test(answer)) return null;
  const stop = /[。！？；!?]|\.(?=\s|$)/;
  let s = start;
  while (s > 0 && !stop.test(para[s - 1])) s--;
  let e = end;
  while (e < para.length && !stop.test(para[e])) e++;
  if (e < para.length) e++;
  const lead = para.slice(s, start);
  const tail = para.slice(end, e);
  const sentence = (lead + para.slice(start, end) + tail).trim();
  // 句子太长就截一截，留空格前后各 60 字
  const l = lead.length > 80 ? '…' + lead.slice(-60) : lead;
  const t = tail.length > 80 ? tail.slice(0, 60) + '…' : tail;
  return { sentence, stem: (l.trimStart() + BLANK + t.trimEnd()).trim(), answer };
}

export async function addTbCloze(
  subject: MistakeSubject,
  card: { stem: string; answer: string },
  ref: { bookId: string; pdf: number; label: string },
  now = Date.now(),
): Promise<string> {
  const s = await loadSettings();
  const m = newMistake(subject);
  await db.mistakes.put({
    ...m,
    createdAt: now,
    updatedAt: now,
    source: { ...m.source, note: ref.label },
    stem: { markdown: `**课本填空**（${ref.label}）\n\n${card.stem}` },
    answerKey: { status: '已录入', markdown: card.answer },
    tbCloze: ref,
    track: '背诵',
    inReview: true,
    ...afterReflection(now, intervalsFor(s, '背诵')),
  });
  return m.id;
}
