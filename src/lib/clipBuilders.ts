/** 错题页、作文页上的「结构化块」→ 摘录（📌 一键发进 Note） */
import { shortDate, sourceLine, type Clip, type ClipSource } from './clip';
import { noteSeedFrom } from './notes';
import type { Annotation, Essay, EssayDraft, Mistake } from './types';

export function mistakeSource(m: Mistake): ClipSource {
  return { label: `${m.subject}${m.outcome === '好题' ? '好题' : '错题'} · ${shortDate(m.createdAt)}${m.source?.note ? ` · ${m.source.note}` : ''}`, href: `#/m/${m.id}` };
}
const base = (m: Mistake, hint?: string): Omit<Clip, 'markdown'> => ({ subject: m.subject, nodeIds: m.nodeIds, mistakeId: m.id, hint: hint || noteSeedFrom(m).category, source: mistakeSource(m) });
const cell = (s = '') => s.replace(/\|/g, '\\|').replace(/\n+/g, ' ');

export function coreClip(m: Mistake): Clip | null {
  if (!m.core?.text.trim()) return null;
  const md = [m.core.text.trim(), m.core.keyStep ? `关键第一步：${m.core.keyStep}` : '', m.core.citation || ''].filter(Boolean).join('\n\n');
  return { ...base(m), markdown: md, imageIds: m.core.sketch ? [m.core.sketch] : undefined };
}

export function altClip(m: Mistake): Clip | null {
  const a = m.altSolution;
  if (!a || !(a.normal || a.quick)) return null;
  const md = ['- **通法**：' + a.normal, '- **快解**：' + a.quick + (a.saves ? `（省掉：${a.saves}）` : ''), a.limits ? '- **不能用**：' + a.limits : ''].filter(Boolean).join('\n');
  return { ...base(m, m.subject === '数学' ? '考场快解法' : '方法与模型'), title: '一题多解', markdown: md };
}

export function experimentClip(m: Mistake): Clip | null {
  const e = m.experiment;
  if (!e || !(e.model || e.principle || e.chain || e.modelSketch)) return null;
  const md = [e.model ? `- **模型**：${e.model}` : '', e.principle ? `- **原理**：${e.principle}` : '', e.errorDir ? `- **误差**：${e.errorDir}` : '', e.chain ? `- **推导链**：${e.chain.replace(/\n+/g, ' → ')}` : ''].filter(Boolean).join('\n');
  return { ...base(m, m.subject === '化学' ? '实验与流程' : '实验'), title: '实验要点', markdown: md, imageIds: e.modelSketch ? [e.modelSketch] : undefined };
}

export function flowClip(m: Mistake): Clip | null {
  const cs = (m.flowCards || []).filter((c) => c.cond || c.purpose);
  if (!cs.length) return null;
  const md = ['| 条件 / 操作 | 目的 | 方程式 |', '|---|---|---|', ...cs.map((c) => `| ${cell(c.cond)} | ${cell(c.purpose)} | ${cell(c.eq)} |`)].join('\n');
  return { ...base(m, '实验与流程'), title: '流程微卡片', markdown: md };
}

/** 自己写的错题笔记（文字 + 插的图、手写），图片保持在原位 */
export function mistakeNoteClip(m: Mistake): Clip | null {
  const md = m.note?.markdown.trim();
  if (!md) return null;
  const ids = [...new Set([...md.matchAll(/!\[[^\]]*\]\(img:([\w-]+)\)/g)].map((x) => x[1]))];
  return { ...base(m), title: `错题笔记：${stemTitle(m)}`, markdown: md, imageIds: ids.length ? ids : undefined };
}
/** 公式换成能直接读的样子（小标题、列表里用）：\frac{1}{n} → 1/n，\cdot → · */
export function plainMath(t: string): string {
  const SYM: Record<string, string> = { cdot: '·', times: '×', div: '÷', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', pi: 'π', alpha: 'α', beta: 'β', theta: 'θ', lambda: 'λ', omega: 'ω', infty: '∞', in: '∈', sqrt: '√', Delta: 'Δ', mu: 'μ', rho: 'ρ', sum: 'Σ', to: '→', rightarrow: '→' };
  // 转义的花括号（集合）先换成占位符，最后再还原
  let x = t
    .replace(/\\\{/g, '\u0001')
    .replace(/\\\}/g, '\u0002')
    .replace(/\\ce\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:left|right)\b/g, '')
    .replace(/\\([a-zA-Z]+)/g, (w, n) => (n === 'frac' || n === 'dfrac' || n === 'tfrac' ? w : SYM[n] ?? ''));
  for (let i = 0; i < 4; i++) x = x.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, (_, a, b) => `${a.length > 1 ? `(${a})` : a}/${b.length > 1 ? `(${b})` : b}`);
  return x.replace(/[{}]/g, '').replace(/\u0001/g, '{').replace(/\u0002/g, '}').replace(/\s+/g, ' ');
}

/** 题目开头一小段，当小标题 */
export function stemTitle(m: Mistake): string {
  const t = plainMath(m.stem.markdown.replace(/!\[[^\]]*\]\([^)]*\)|\[图\d+\]/g, '').replace(/\$+/g, '').replace(/[#*>\n]+/g, ' ')).trim();
  return t.length > 24 ? t.slice(0, 24) + '…' : t || '（图片题）';
}

export function tripletClip(m: Mistake): Clip | null {
  const t = m.triplet;
  if (!t || !(t.macro || t.micro || t.symbol)) return null;
  return { ...base(m, '按章'), title: '三重表征', markdown: ['| 宏观 | 微观 | 符号 |', '|---|---|---|', `| ${cell(t.macro)} | ${cell(t.micro)} | ${cell(t.symbol)} |`].join('\n') };
}

// ---------------- 作文 ----------------
const essaySubject = (e: Essay) => (e.task === '语文作文' ? '语文' : '英语') as Clip['subject'];
export function essaySource(e: Essay, version: number, extra = ''): ClipSource {
  const title = e.drafts[version - 1]?.title || e.drafts[0]?.title || '';
  return { label: `${shortDate(e.createdAt)} ${e.task}${title ? `《${title}》` : ''}${e.drafts.length > 1 ? ` 第 ${version} 稿` : ''}${extra ? ` · ${extra}` : ''}`, href: `#/essay/${e.id}` };
}

/** 一条批注 → 对比卡：升格 / 亮点进写作素材，错误进高频错误 */
export function annotationMarkdown(a: Annotation): { md: string; good: boolean } {
  const good = a.type === '亮点' || a.type === '表达提升';
  if (a.type === '亮点') return { md: `> ${a.original}\n\n亮点：${a.comment}`, good };
  if (a.type === '表达提升') return { md: `原句：${a.original}  \n升格：**${a.suggestion || ''}**\n\n为什么好：${a.comment}`, good };
  return { md: `~~${a.original}~~ → **${a.suggestion || ''}**（${a.grammar || a.type}）\n\n${a.comment}`, good };
}

export function annotationsClip(e: Essay, version: number, picked: { a: Annotation; no: number }[]): Clip | null {
  if (!picked.length) return null;
  const subject = essaySubject(e);
  const parts = picked.map(({ a }) => annotationMarkdown(a));
  const good = parts.every((p) => p.good);
  const hint = subject === '英语' ? (good ? '写作素材' : '高频错误') : good ? '作文素材' : '语言文字运用';
  const md = parts.map((p) => p.md).join('\n\n');
  const nos = picked.map((p) => p.no).join('、');
  return { subject, hint, markdown: md, source: essaySource(e, version, `批注 ${nos}`) };
}

export function essayTextClip(e: Essay, version: number, what: string, md: string, good = true): Clip {
  const subject = essaySubject(e);
  return { subject, hint: subject === '英语' ? (good ? '写作素材' : '高频错误') : good ? '作文素材' : '语言文字运用', markdown: md, source: essaySource(e, version, what) };
}

// ---------------- 好句迁移 ----------------
/** 作文里改好的句子：表达提升的升格句、改写后 AI 说「还可以」的句子、最佳句子 */
export function goodSentences(d: EssayDraft): { original: string; better: string }[] {
  const out: { original: string; better: string }[] = [];
  for (const a of d.annotations || []) {
    if (a.type === '表达提升' && a.suggestion) out.push({ original: a.original, better: a.suggestion });
    if (a.rewrite?.better) out.push({ original: a.rewrite.text, better: a.rewrite.better });
  }
  const best = d.grade?.best && d.sentences?.[d.grade.best.i]?.text;
  if (best) out.push({ original: best, better: best });
  const seen = new Set<string>();
  return out.filter((x) => !seen.has(x.better) && seen.add(x.better)).slice(0, 5);
}
/** 仿写任务写成 Note 正文：每句一节，下面是待完成的仿写（打勾表示写完） */
export function imitationMarkdown(e: Essay, version: number, list: { original: string; better: string }[], items: { pattern: string; why: string; tasks: { topic: string; cue: string }[] }[]): string {
  const blocks = items.map((it, i) => {
    const src = list[i];
    const head = it.pattern || `第 ${i + 1} 句`;
    const sent = src && src.original !== src.better ? `原句：~~${src.original}~~ → 改好：**${src.better}**` : src ? `好句：**${src.better}**` : '';
    const tasks = it.tasks.map((t) => `- [ ] 仿写${t.topic ? `（${t.topic}）` : ''}：${t.cue}\n\n  我的仿写：`).join('\n');
    return [`## ${i + 1}. ${head}`, sent, it.why ? `为什么好：${it.why}` : '', tasks].filter(Boolean).join('\n\n');
  });
  return [sourceLine(essaySource(e, version, '好句仿写')), ...blocks].join('\n\n');
}
