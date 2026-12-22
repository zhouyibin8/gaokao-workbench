/**
 * 作文批改（SPEC 7）：切句、统计字数 / 词数、校验批注、按规则算分、版本对比、高频语法错误。
 * 不依赖浏览器，可单测。
 */
import rubrics from '../../data/essay-rubrics.json';
import { charDiff, mergeOps, type DiffOp } from './cer';
import { ANN_TYPES, type AnnType, type Annotation, type Essay, type EssayDraft, type EssayGrade, type EssaySentence, type EssayTask } from './types';

export const UNCLEAR = '【?】';

// ---------------- 切句 ----------------
const ZH_END = /[。！？；，!?;]/;
const ZH_CLOSE = /[”’」』）)》"]/;
const EN_ABBR = /\b(Mr|Mrs|Ms|Dr|St|Prof|Sr|Jr|vs|etc|e\.g|i\.e|No|a\.m|p\.m)\.$/i;

/** 中文按 。！？；， 切（SPEC 7.3），英文按 . ! ? 切；保留段落号 */
export function splitSentences(text: string, lang: 'zh' | 'en'): EssaySentence[] {
  const paras = text
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out: EssaySentence[] = [];
  paras.forEach((p, para) => {
    let buf = '';
    for (let i = 0; i < p.length; i++) {
      const ch = p[i];
      buf += ch;
      let end = false;
      if (lang === 'zh') end = ZH_END.test(ch);
      else if (/[.!?]/.test(ch)) {
        const next = p[i + 1];
        end = (next === undefined || /[\s"”’)]/.test(next)) && !EN_ABBR.test(buf.trim());
        if (/\d/.test(p[i - 1] || '') && /\d/.test(next || '')) end = false;
      }
      if (end) {
        // 句末的引号、括号跟着这一句
        while (i + 1 < p.length && ZH_CLOSE.test(p[i + 1])) buf += p[++i];
        if (buf.trim()) out.push({ text: lang === 'en' ? buf.trim() : buf, para });
        buf = '';
      }
    }
    if (buf.trim()) out.push({ text: lang === 'en' ? buf.trim() : buf, para });
  });
  return out;
}

export function numbered(sentences: EssaySentence[]): string {
  let para = -1;
  return sentences
    .map((s, i) => {
      const head = s.para !== para ? (para >= 0 ? '\n' : '') + `（第${s.para + 1}段）\n` : '';
      para = s.para;
      return `${head}[${i}] ${s.text}`;
    })
    .join('\n');
}

/** 语文：不计空白的字符数（含标点，接近方格稿的算法）；英语：词数 */
export function essayLength(text: string, lang: 'zh' | 'en'): number {
  if (lang === 'zh') return text.replace(/\s/g, '').replace(/【\?】/g, '').length;
  return (text.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) || []).length;
}

export const langOf = (task: EssayTask): 'zh' | 'en' => (task === '语文作文' ? 'zh' : 'en');

// ---------------- 批注校验 ----------------
/**
 * 保证批注精确挂在句子上：编号越界、原文片段不在这一句里的，先在前后句找，找不到就在全文找；
 * 都找不到就丢掉（宁缺毋滥）。同一句同一片段重复的去掉。
 */
export function anchorAnnotations(raw: Annotation[], sentences: EssaySentence[]): Annotation[] {
  const out: Annotation[] = [];
  const seen = new Set<string>();
  for (const a of raw) {
    if (!ANN_TYPES.includes(a.type)) continue;
    const orig = a.original.trim();
    let i = Number.isInteger(a.i) && a.i >= 0 && a.i < sentences.length ? a.i : -1;
    const has = (k: number) => k >= 0 && k < sentences.length && (!orig || sentences[k].text.includes(orig));
    if (!has(i)) {
      const near = [i - 1, i + 1, i - 2, i + 2].find((k) => has(k));
      i = near !== undefined ? near : orig ? sentences.findIndex((s) => s.text.includes(orig)) : -1;
    }
    if (i < 0) continue;
    const key = `${i}|${a.type}|${orig}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...a, i, original: orig, suggestion: a.suggestion?.trim() || undefined });
  }
  return out.sort((x, y) => x.i - y.i);
}

// ---------------- 评分 ----------------
interface ZhRule {
  typoEach: number;
  typoMax: number;
  noTitle: number;
  shortPer50: number;
}
export function rubricFor(task: EssayTask) {
  return (rubrics as Record<string, unknown>)[task] as {
    max: number;
    dims?: { key: string; max: number; desc: string }[];
    bands?: { name: string; min: number; max: number; desc: string }[];
    minLength?: number;
    targetLength?: number;
    rules?: ZhRule;
    lengthUnit: string;
  };
}

/** 错别字扣分：重复的不计（SPEC 7.4） */
export function uniqueTypos(anns: Annotation[]): string[] {
  return [...new Set(anns.filter((a) => a.type === '错别字').map((a) => a.original))].filter(Boolean);
}

export function computeGrade(
  task: EssayTask,
  ai: { scores?: Record<string, number>; score?: number; band?: string; overall: string; upgrades: string[]; best?: { i: number; why: string }; dims?: Record<string, number>; dimNotes?: Record<string, string> },
  ctx: { title: string; text: string; annotations: Annotation[] },
): EssayGrade {
  const r = rubricFor(task);
  const lang = langOf(task);
  const length = essayLength(ctx.text, lang);
  const deductions: { rule: string; points: number }[] = [];
  const scores: Record<string, number> = {};
  let total: number;
  if (r.dims) {
    for (const d of r.dims) scores[d.key] = Math.max(0, Math.min(d.max, Math.round(Number(ai.scores?.[d.key]) || 0)));
    const rules = r.rules!;
    const typos = uniqueTypos(ctx.annotations);
    if (typos.length) deductions.push({ rule: `错别字 ${typos.length} 个（重复不计，最多扣 ${rules.typoMax} 分）`, points: Math.min(rules.typoMax, typos.length * rules.typoEach) });
    if (!ctx.title.trim()) deductions.push({ rule: '缺标题', points: rules.noTitle });
    if (r.minLength && length < r.minLength) {
      const p = Math.ceil((r.minLength - length) / 50) * rules.shortPer50;
      deductions.push({ rule: `字数 ${length}，不足 ${r.minLength}（每少 50 字扣 ${rules.shortPer50} 分）`, points: p });
    }
    total = Object.values(scores).reduce((a, b) => a + b, 0) - deductions.reduce((a, b) => a + b.points, 0);
  } else {
    total = Math.round(Number(ai.score) || 0);
    // 读后续写的专项维度（只作诊断）
    if (ai.dims) Object.assign(scores, ai.dims);
  }
  total = Math.max(0, Math.min(r.max, total));
  const band = r.bands ? r.bands.find((b) => total >= b.min && total <= b.max)?.name || ai.band : undefined;
  return { scores, deductions, total, max: r.max, band, overall: ai.overall, upgrades: ai.upgrades.slice(0, 3), best: ai.best, length, at: Date.now(), ...(ai.dimNotes ? { dimNotes: ai.dimNotes } : {}) };
}

// ---------------- 高频语法错误（英语） ----------------
export function grammarStats(annsList: Annotation[][]): { kind: string; n: number; examples: Annotation[] }[] {
  const m = new Map<string, Annotation[]>();
  for (const anns of annsList) for (const a of anns) if (a.grammar) m.set(a.grammar, [...(m.get(a.grammar) || []), a]);
  return [...m.entries()].map(([kind, xs]) => ({ kind, n: xs.length, examples: xs.slice(-3) })).sort((a, b) => b.n - a.n);
}

// ---------------- 个人高频错误库 ----------------
export interface ErrorBankRow {
  /** 英语：语法错误类型（时态、主谓一致…），没有就用批注类型；语文：批注类型 */
  kind: string;
  /** 一共出现几次（每篇只算最后批改的那一稿） */
  n: number;
  /** 出现在几篇作文里 */
  essays: number;
  /** 最近 3 篇里有几篇还在犯 */
  recent: number;
  examples: { original: string; suggestion?: string; essayId: string; at: number }[];
}
/**
 * 多篇作文里反复出现的错误：每篇取最后一次批改的那稿，按错误标签汇总，
 * 出现在 2 篇以上的排前面（是个人习惯错误，不是偶然）。亮点、表达提升不算错误。
 */
export function errorBank(essays: Essay[]): ErrorBankRow[] {
  const graded = essays
    .map((e) => ({ e, d: [...e.drafts].reverse().find((d) => d.grade && d.annotations?.length) }))
    .filter((x): x is { e: Essay; d: EssayDraft } => !!x.d)
    .sort((a, b) => b.d.grade!.at - a.d.grade!.at);
  const recentIds = new Set(graded.slice(0, 3).map((x) => x.e.id));
  const m = new Map<string, ErrorBankRow & { ids: Set<string> }>();
  for (const { e, d } of graded) {
    const lang = langOf(e.task);
    for (const a of d.annotations || []) {
      if (a.type === '亮点' || a.type === '表达提升') continue;
      const kind = (lang === 'en' && a.grammar) || annLabel(a.type, lang);
      const row = m.get(kind) || { kind, n: 0, essays: 0, recent: 0, examples: [] as ErrorBankRow["examples"], ids: new Set<string>() };
      row.n++;
      if (!row.ids.has(e.id)) {
        row.ids.add(e.id);
        row.essays++;
        if (recentIds.has(e.id)) row.recent++;
      }
      if (row.examples.length < 4) row.examples.push({ original: a.original, suggestion: a.suggestion, essayId: e.id, at: d.grade!.at });
      m.set(kind, row);
    }
  }
  return [...m.values()].map(({ ids: _ids, ...r }) => r).sort((a, b) => b.essays - a.essays || b.n - a.n);
}

/** 批注类型的显示名（英语的「错别字」叫「拼写」，「病句」叫「语法」） */
export function annLabel(t: AnnType, lang: 'zh' | 'en'): string {
  if (lang === 'en') return t === '错别字' ? '拼写' : t === '病句' ? '语法' : t;
  return t;
}

/** 在句子里把 original 换成「删除线 + 插入」的修订痕迹，返回片段 */
export function revisionParts(sentence: string, a: Pick<Annotation, 'original' | 'suggestion'>): { before: string; del: string; ins: string; after: string } | null {
  if (!a.original) return null;
  const k = sentence.indexOf(a.original);
  if (k < 0) return null;
  return { before: sentence.slice(0, k), del: a.original, ins: a.suggestion || '', after: sentence.slice(k + a.original.length) };
}

// ---------------- 两稿对比 ----------------

/** 中文按字、英文按词比较；英文先把每个词映射成一个私用区字符再做字符级 diff */
export function diffDrafts(a: string, b: string, lang: 'zh' | 'en'): DiffOp[] {
  if (lang === 'zh') return mergeOps(charDiff(a, b).ops);
  const tok = (s: string) => s.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*|\s+|[^\sA-Za-z]/g) || [];
  const ta = tok(a);
  const tb = tok(b);
  const dict = new Map<string, string>();
  const back: string[] = [];
  const enc = (ts: string[]) =>
    ts
      .map((t) => {
        if (!dict.has(t)) {
          dict.set(t, String.fromCharCode(0xe000 + back.length));
          back.push(t);
        }
        return dict.get(t)!;
      })
      .join('');
  const ops = charDiff(enc(ta), enc(tb)).ops.map((o) => ({
    ...o,
    ref: [...o.ref].map((c) => back[c.charCodeAt(0) - 0xe000] ?? c).join(''),
    hyp: [...o.hyp].map((c) => back[c.charCodeAt(0) - 0xe000] ?? c).join(''),
  }));
  return mergeOps(ops);
}

/**
 * 老师打分反哺批改：近 3–5 篇同类作文里「老师分数和 AI 估分的差」+ 老师扣分/加分而 AI 没看准的一两句，
 * 作为上下文喂给批改提示词。只用学生自己填的老师分数和备注，不编。
 */
export function teacherCalibration(essays: Essay[], task: EssayTask, excludeId?: string, max = 5): string {
  const lang = (t: EssayTask) => (t === '语文作文' ? '语文' : '英语');
  const rows = essays
    .filter((e) => e.id !== excludeId && lang(e.task) === lang(task) && e.teacherScore != null)
    .map((e) => ({ e, g: [...e.drafts].reverse().find((d) => d.grade)?.grade }))
    .filter((x) => x.g || x.e.teacherNote?.trim())
    .sort((a, b) => b.e.updatedAt - a.e.updatedAt)
    .slice(0, max);
  if (!rows.length) return '';
  const lines = rows.map(({ e, g }) => {
    const diff = g ? e.teacherScore! - g.total : null;
    const head = g ? `${e.task}：AI 估 ${g.total}，老师 ${e.teacherScore}（${diff! > 0 ? '老师高 ' + diff : diff! < 0 ? '老师低 ' + -diff! : '一致'}）` : `${e.task}：老师 ${e.teacherScore}`;
    return `- ${head}${e.teacherNote?.trim() ? '；' + e.teacherNote.trim().slice(0, 80) : ''}`;
  });
  const diffs = rows.filter((x) => x.g).map((x) => x.e.teacherScore! - x.g!.total);
  const avg = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : 0;
  const trend = diffs.length >= 2 && Math.abs(avg) >= 1 ? `\n平均来看老师比 AI ${avg > 0 ? '宽' : '严'}约 ${Math.abs(avg).toFixed(1)} 分。` : '';
  return lines.join('\n') + trend;
}

/**
 * 读后续写：从转写的试卷文字里认出两句段首句（「Paragraph 1: …」「Para. 2 …」「第一段：…」），
 * 剩下的当原文。认不出就全部当原文。
 */
export function splitOpeners(text: string): { passage: string; openers: string[] } {
  const re = /^\s*(?:Paragraph|Para\.?|P)\s*([12])\s*[:：.．]?\s*(.+)$|^\s*第\s*([一二12])\s*段\s*[:：]?\s*(.+)$/gim;
  const openers: string[] = [];
  const rest = text.replace(re, (_m, n1, t1, n2, t2) => {
    const n = n1 || (n2 === '一' || n2 === '1' ? '1' : '2');
    openers[Number(n) - 1] = String(t1 || t2).trim();
    return '';
  });
  return { passage: rest.replace(/\n{3,}/g, '\n\n').trim(), openers: openers.filter((x) => x !== undefined).length ? [openers[0] || '', openers[1] || ''] : [] };
}
