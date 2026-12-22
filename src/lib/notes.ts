/**
 * Notes 的素材整理（SPEC 8）：按主题从本机数据里挑相关的错题、单词、作文批注，拼成给 AI 的素材。
 * 只发素材的文字（题干、核心句、错因、批注），不发图片。
 */
import { causeName } from './causes';
import { CURRICULA, pathOf } from './curriculum';
import { queryTerms } from './textbook';
import type { Annotation, Essay, Mistake, NoteSubject, VocabEntry } from './types';

export function nodeName(m: Mistake): string {
  const nodes = CURRICULA.find((c) => c.subject === m.subject)?.nodes || [];
  return m.nodeIds.map((id) => pathOf(nodes, id).join(' › ')).join('；');
}

/** 和主题相关的错题：按主题词在题干、核心句、课名里的命中数排序 */
export function relatedMistakes(all: Mistake[], subject: NoteSubject, topic: string, k = 12): Mistake[] {
  const qt = queryTerms(topic);
  const xs = all.filter((m) => !m.deletedAt && m.subject === subject);
  if (!qt.length) return xs.sort((a, b) => b.createdAt - a.createdAt).slice(0, k);
  return xs
    .map((m) => {
      const hay = [m.stem.markdown, m.core?.text, nodeName(m), m.reflection?.nextTime].join(' ');
      const terms = new Set(queryTerms(hay));
      return { m, s: qt.filter((t) => terms.has(t)).length };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || b.m.createdAt - a.m.createdAt)
    .slice(0, k)
    .map((x) => x.m);
}

export function mistakeMaterial(ms: Mistake[]): string {
  return ms
    .map((m, i) => {
      const causes = (m.reflection?.causeCodes || m.diagnosis?.causeCodes || []).map((c) => `${c} ${causeName(c)}`).join('、');
      return [
        `[错题${i + 1}] ${nodeName(m) || ''}`,
        `题目：${m.stem.markdown.replace(/\s+/g, ' ').slice(0, 300)}`,
        m.myAnswerText ? `我的答案：${m.myAnswerText.replace(/\s+/g, ' ').slice(0, 160)}` : '',
        m.diagnosis?.errorStep ? `错在：${m.diagnosis.errorStep.slice(0, 120)}` : '',
        causes ? `错因：${causes}` : '',
        m.core?.text ? `核心句：${m.core.text}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n');
}

export function vocabMaterial(vs: VocabEntry[], topic: string): string {
  const q = topic.trim();
  const pick = vs.filter((v) => !q || (v.topic || '').includes(q) || q.includes(v.topic || '\u0000')).slice(0, 120);
  const list = pick.length ? pick : vs.slice(0, 120);
  return list
    .map((v) => `${v.lemma} | ${v.card.senses.map((s) => `${s.pos} ${s.zh}`).join('；')} | ${v.level}${v.topic ? ` | 话题：${v.topic}` : ''}${v.card.collocations.length ? ` | ${v.card.collocations.slice(0, 2).map((c) => c.phrase).join(', ')}` : ''}`)
    .join('\n');
}

/** 作文批注：语法错误、病句、亮点句、升格建议 */
export function essayMaterial(es: Essay[], subject: '英语' | '语文', types?: Annotation['type'][]): string {
  const out: string[] = [];
  for (const e of es.filter((x) => x.subject === subject)) {
    const d = [...e.drafts].reverse().find((x) => x.annotations?.length);
    if (!d) continue;
    for (const a of d.annotations!) if (!types || types.includes(a.type)) out.push(`[${e.task}·${a.type}${a.grammar ? '·' + a.grammar : ''}] ${a.original}${a.suggestion ? ' → ' + a.suggestion : ''}（${a.comment}）`);
    if (!types && d.grade) out.push(...d.grade.upgrades.map((u) => `[${e.task}·升格] ${u}`));
  }
  return out.slice(0, 120).join('\n');
}
