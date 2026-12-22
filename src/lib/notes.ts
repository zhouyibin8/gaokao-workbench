/**
 * Notes 的素材整理（SPEC 8）：按主题从本机数据里挑相关的错题、单词、作文批注，拼成给 AI 的素材。
 * 只发素材的文字（题干、核心句、错因、批注），不发图片。
 */
import { displayPath, topicKey } from './curriculum/knowledge';
import { causeName } from './causes';
import { queryTerms } from './textbook';
import type { Annotation, Essay, Mistake, Note, NoteSubject, VocabEntry } from './types';

export function nodeName(m: Mistake): string {
  return m.nodeIds.map((id) => displayPath(m.subject, id).join(' › ')).join('；');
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
        m.note?.markdown.trim() ? `我的笔记：${m.note.markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, '（图）').replace(/\s+/g, ' ').slice(0, 400)}` : '',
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

/** 从一道错题生成 Note：错题页把这些放进 sessionStorage，Notes 页打开时预填 */
export const NOTE_SEED = 'noteSeed';
export interface NoteSeed {
  subject: NoteSubject;
  topic: string;
  category: string;
  mistakeIds: string[];
  /** 新 Note 挂到这道题的知识点上 */
  nodeId?: string;
}

const cleanName = (s: string) =>
  s
    .replace(/^(题型|模型|基本功)[零一二两三四五六七八九十\d]+[：:]\s*/, '')
    .replace(/^(选必\d(赠课)?|直播)\s*第\d+节\s*/, '')
    .replace(/^第[零一二两三四五六七八九十\d]+[节章]\s*/, '')
    .replace(/[（(]直播讲[)）]/, '')
    .trim();

/** 一道错题适合起什么主题、放哪个分类 */
export function noteSeedFrom(m: Mistake): NoteSeed {
  const p = m.nodeIds[0] ? displayPath(m.subject, m.nodeIds[0]) : [];
  const last = p.at(-1) || '';
  // 只挂到「某本册」这一级时，用专题名（如「数列」）；否则用最细的那一级（如「数列求和」「分离定律」）
  const topic = p.length >= 2 && !/册$/.test(last) ? cleanName(last) : cleanName(p[0] || '') || (m.core?.text || '').replace(/\s+/g, ' ').slice(0, 20);
  const path = p.join(' ');
  const cat = (() => {
    switch (m.subject) {
      case '生物':
        return '节';
      case '英语':
        return /语法/.test(path) ? '语法专题' : /词汇/.test(path) ? '话题词汇' : /写作|续写/.test(path) ? '写作素材' : '高频错误';
      case '语文':
        return /默写/.test(path) ? '默写易错字' : /诗/.test(path) ? '古诗鉴赏' : /文言/.test(path) ? '文言文' : /写作/.test(path) ? '作文素材' : '语言文字运用';
      default:
        return '方法与模型';
    }
  })();
  return { subject: m.subject, topic, category: cat, mistakeIds: [m.id], nodeId: m.nodeIds[0] };
}

/** 同一专题（知识结构里的，重点册 + 创新册、不同学期的同一专题都算）的其他错题，新的在前 */
export function sameTopicMistakes(all: Mistake[], ids: string[], k = 8): Mistake[] {
  const seeds = all.filter((m) => ids.includes(m.id));
  const keys = new Set(seeds.flatMap((m) => m.nodeIds.map(topicKey)));
  if (!keys.size) return [];
  return all
    .filter((m) => !m.deletedAt && !ids.includes(m.id) && seeds.some((s) => s.subject === m.subject) && m.nodeIds.some((id) => keys.has(topicKey(id))))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, k);
}

/**
 * Note 里「导入错题笔记」的候选：同一科、自己写过错题笔记的题。
 * 和这篇 Note 越相关越靠前：用它起草的 > 同一知识点 > 同一专题 > 题目里有 Note 标题的词。score 0 的是同科其他题。
 */
export function mistakeNoteCandidates(all: Mistake[], note: Pick<Note, 'subject' | 'title' | 'nodeId' | 'fromMistakes' | 'markdown'>): { m: Mistake; score: number; imported: boolean }[] {
  const terms = queryTerms(note.title);
  const key = note.nodeId ? topicKey(note.nodeId) : '';
  return all
    .filter((m) => !m.deletedAt && m.subject === note.subject && m.note?.markdown.trim())
    .map((m) => {
      let score = 0;
      if (note.fromMistakes?.includes(m.id)) score += 4;
      if (note.nodeId && m.nodeIds.includes(note.nodeId)) score += 3;
      else if (key && m.nodeIds.some((id) => topicKey(id) === key)) score += 2;
      if (terms.length) {
        const hay = new Set(queryTerms([m.stem.markdown, m.core?.text, m.note?.markdown, nodeName(m)].join(' ')));
        if (terms.some((t) => hay.has(t))) score += 1;
      }
      return { m, score, imported: note.markdown.includes(`(#/m/${m.id})`) };
    })
    .sort((a, b) => Number(a.imported) - Number(b.imported) || b.score - a.score || b.m.createdAt - a.m.createdAt);
}
