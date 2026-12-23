/**
 * 模型输出的 JSON 校验（SPEC 12：需要单元测试）。每个函数要么返回规整后的对象，要么抛出带原因的错误。
 * 宽进严出：缺可选字段给默认值；必填字段缺失或类型不对就报错，由调用方重试或提示。
 */
import { isCauseCode } from './causes';
import { OUTCOMES, type Outcome } from './types';

export class SchemaError extends Error {}

function obj(j: unknown): Record<string, unknown> {
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new SchemaError('输出不是 JSON 对象');
  return j as Record<string, unknown>;
}
function str(o: Record<string, unknown>, k: string, required = true): string {
  const v = o[k];
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  if (required) throw new SchemaError(`缺少字段 ${k}`);
  return '';
}
function strArr(o: Record<string, unknown>, k: string): string[] {
  const v = o[k];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new SchemaError(`${k} 应该是数组`);
  return v.map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '')).filter(Boolean);
}
/** 去掉选项开头的「A.」「(B)」等 */
export function stripOptionLabel(s: string): string {
  return s.replace(/^\s*[（(]?[A-H][)）.．、:：]\s*/, '');
}

export function vStem(j: unknown): { stem: string; options: string[] } {
  const o = obj(j);
  const stem = str(o, 'stem_markdown');
  if (!stem) throw new SchemaError('题干为空');
  return { stem, options: strArr(o, 'options').map(stripOptionLabel) };
}

export function vText(j: unknown): string {
  return str(obj(j), 'text');
}

export function vAnswer(j: unknown): { answer: string; markdown: string } {
  const o = obj(j);
  const answer = str(o, 'answer', false);
  const markdown = str(o, 'markdown', false);
  if (!answer && !markdown) throw new SchemaError('没有识别出答案');
  return { answer, markdown };
}

export function vTag(j: unknown, nodeCount: number, typeCount: number): { nodes: number[]; type: number | null; difficulty: number | null } {
  const o = obj(j);
  const nodes = (Array.isArray(o.nodes) ? o.nodes : [])
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0 && n < nodeCount)
    .slice(0, 2);
  const t = Number(o.type);
  const d = Number(o.difficulty);
  return {
    nodes: [...new Set(nodes)],
    type: Number.isInteger(t) && t >= 0 && t < typeCount ? t : null,
    difficulty: Number.isInteger(d) && d >= 1 && d <= 5 ? d : null,
  };
}

export interface DiagnosisOut {
  errorStep: string;
  causeCodes: string[];
  agrees: boolean;
  reason: string;
  hints: [string, string];
  solution: string;
  suspectAnswerKey: boolean;
  core: string;
  /** 理科计算大题：关键第一步（选填） */
  keyStep?: string;
  /** 概念性错误的反驳文本：直觉 → 为什么不对 → 课本表述 */
  refute?: Refutation;
}
export interface Refutation {
  intuition: string;
  why: string;
  textbook: string;
}
export function vRefute(v: unknown): Refutation | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const r = { intuition: str(o, 'intuition', false), why: str(o, 'why', false), textbook: str(o, 'textbook', false) };
  return r.intuition && r.why ? r : undefined;
}
export function vDiagnosis(j: unknown): DiagnosisOut {
  const o = obj(j);
  const hints = strArr(o, 'hints');
  if (hints.length < 2) throw new SchemaError('提示少于 2 条');
  const solution = str(o, 'solution');
  if (!solution) throw new SchemaError('没有解析');
  return {
    errorStep: str(o, 'error_step', false),
    causeCodes: strArr(o, 'cause_codes').filter(isCauseCode).slice(0, 2),
    agrees: o.agrees === true || o.agrees === 'true',
    reason: str(o, 'reason', false),
    hints: [hints[0], hints[1]],
    solution,
    suspectAnswerKey: o.suspect_answer_key === true || o.suspect_answer_key === 'true',
    core: str(o, 'core', false),
    keyStep: str(o, 'key_step', false) || undefined,
    refute: vRefute(o.refute),
  };
}

export function vCoreFull(j: unknown): { core: string; keyStep?: string } {
  return { core: vCore(j), keyStep: str(obj(j), 'key_step', false) || undefined };
}
export function vCore(j: unknown): string {
  const c = str(obj(j), 'core');
  if (!c) throw new SchemaError('核心一句话为空');
  return c;
}

export interface VariantOut {
  stem: string;
  options: string[];
  answer: string;
  solution: string;
  changed: string;
}
export function vVariant(j: unknown): VariantOut {
  const o = obj(j);
  const out = {
    stem: str(o, 'stem'),
    options: strArr(o, 'options').map(stripOptionLabel),
    answer: str(o, 'answer'),
    solution: str(o, 'solution', false),
    changed: str(o, 'changed', false),
  };
  if (!out.stem || !out.answer) throw new SchemaError('变式题缺题干或答案');
  return out;
}

export function vSolve(j: unknown): string {
  const a = str(obj(j), 'answer');
  if (!a) throw new SchemaError('没有答案');
  return a;
}

/** 录题时的诊断：诊断字段 + 标注（课次、题型、难度）+ 结果 + AI 的答案 */
export interface EntryDiagnosisOut extends DiagnosisOut {
  tag: { nodes: number[]; type: number | null; difficulty: number | null };
  outcome: Outcome | null;
  answer: string;
  /** 学生选的选项字母（大写、排序、去重） */
  mine: string[];
}
export function vEntryDiagnosis(j: unknown, nodeCount: number, typeCount: number): EntryDiagnosisOut {
  const d = vDiagnosis(j);
  const o = obj(j);
  const oc = str(o, 'outcome', false) as Outcome;
  const mine = [...new Set(str(o, 'mine', false).toUpperCase().replace(/[^A-H]/g, ''))].sort();
  return { ...d, tag: vTag(j, nodeCount, typeCount), outcome: OUTCOMES.includes(oc) ? oc : null, answer: str(o, 'answer', false), mine };
}

// ---------------- Phase 2 ----------------
export interface DictOut {
  lemma: string;
  isPhrase: boolean;
  phonetic: { uk?: string; us?: string };
  senses: { pos: string; zh: string }[];
  sense: number;
  forms: Record<string, string>;
  derivatives: { word: string; pos: string; zh: string }[];
  collocations: { phrase: string; zh: string }[];
  confusables: { word: string; diff: string }[];
}
const FORM_KEYS = ['plural', 'third', 'past', 'pp', 'ing', 'comparative', 'superlative'];
function objArr<T>(o: Record<string, unknown>, k: string, pick: (x: Record<string, unknown>) => T | null, max: number): T[] {
  const v = o[k];
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => (x && typeof x === 'object' ? pick(x as Record<string, unknown>) : null))
    .filter((x): x is T => x !== null)
    .slice(0, max);
}
const s = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
export function vDict(j: unknown): DictOut {
  const o = obj(j);
  const lemma = str(o, 'lemma');
  if (!lemma) throw new SchemaError('没有原形');
  const senses = objArr(o, 'senses', (x) => (s(x.zh) ? { pos: s(x.pos), zh: s(x.zh) } : null), 6);
  if (!senses.length) throw new SchemaError('没有释义');
  const ph = (o.phonetic && typeof o.phonetic === 'object' ? o.phonetic : {}) as Record<string, unknown>;
  const clean = (p: string) => p.replace(/^[/[]|[/\]]$/g, '');
  const forms: Record<string, string> = {};
  const fo = (o.forms && typeof o.forms === 'object' ? o.forms : {}) as Record<string, unknown>;
  for (const k of FORM_KEYS) if (s(fo[k])) forms[k] = s(fo[k]);
  const sense = Number(o.sense);
  return {
    lemma,
    isPhrase: o.is_phrase === true || /\s/.test(lemma),
    phonetic: { uk: clean(s(ph.uk)) || undefined, us: clean(s(ph.us)) || undefined },
    senses,
    sense: Number.isInteger(sense) && sense >= 0 && sense < senses.length ? sense : 0,
    forms,
    derivatives: objArr(o, 'derivatives', (x) => (s(x.word) ? { word: s(x.word), pos: s(x.pos), zh: s(x.zh) } : null), 6),
    collocations: objArr(o, 'collocations', (x) => (s(x.phrase) ? { phrase: s(x.phrase), zh: s(x.zh) } : null), 4),
    confusables: objArr(o, 'confusables', (x) => (s(x.word) ? { word: s(x.word), diff: s(x.diff) } : null), 2),
  };
}
export function vSense(j: unknown, count: number): number {
  const n = Number(obj(j).sense);
  if (!Number.isInteger(n) || n < 0 || n >= count) throw new SchemaError('义项序号不对');
  return n;
}
export function vTopics(j: unknown, allowed: string[]): Record<string, string> {
  const t = obj(j).topics;
  if (!t || typeof t !== 'object') throw new SchemaError('没有 topics');
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(t as Record<string, unknown>)) if (typeof v === 'string' && allowed.includes(v.trim())) out[k.toLowerCase()] = v.trim();
  return out;
}

export function vEssayText(j: unknown): { title: string; text: string } {
  const o = obj(j);
  const text = str(o, 'text');
  if (!text) throw new SchemaError('转写为空');
  return { title: str(o, 'title', false), text };
}
export interface EssayGradeOut {
  annotations: { i: number; type: string; original: string; suggestion: string; comment: string; grammar?: string }[];
  scores?: Record<string, number>;
  score?: number;
  band?: string;
  overall: string;
  upgrades: string[];
  best?: { i: number; why: string };
  dims?: Record<string, number>;
  dimNotes?: Record<string, string>;
}
export function vEssayGrade(j: unknown, english: boolean): EssayGradeOut {
  const o = obj(j);
  const anns = objArr(
    o,
    'annotations',
    (x) => (s(x.comment) || s(x.suggestion) ? { i: Number(x.i), type: s(x.type), original: s(x.original), suggestion: s(x.suggestion), comment: s(x.comment), grammar: s(x.grammar) || undefined } : null),
    40,
  );
  const overall = str(o, 'overall', false);
  const upgrades = strArr(o, 'upgrades');
  if (!overall && !upgrades.length) throw new SchemaError('没有总评');
  const b = o.best && typeof o.best === 'object' ? (o.best as Record<string, unknown>) : null;
  const best = b && Number.isInteger(Number(b.i)) ? { i: Number(b.i), why: s(b.why) } : undefined;
  if (english) {
    const score = Number(o.score);
    if (!Number.isFinite(score)) throw new SchemaError('没有分数');
    const dm = o.dims && typeof o.dims === 'object' ? (o.dims as Record<string, unknown>) : null;
    const dn = o.dimNotes && typeof o.dimNotes === 'object' ? (o.dimNotes as Record<string, unknown>) : null;
    const dims = dm ? Object.fromEntries(Object.entries(dm).map(([k, v]) => [k, Math.max(0, Math.min(5, Math.round(Number(v) || 0)))])) : undefined;
    const dimNotes = dn ? Object.fromEntries(Object.entries(dn).map(([k, v]) => [k, s(v)])) : undefined;
    return { annotations: anns, score, band: s(o.band), overall, upgrades, best, dims, dimNotes };
  }
  const sc = o.scores && typeof o.scores === 'object' ? (o.scores as Record<string, unknown>) : null;
  if (!sc) throw new SchemaError('没有分项分数');
  const scores = Object.fromEntries(Object.entries(sc).map(([k, v]) => [k, Number(v) || 0]));
  return { annotations: anns, scores, overall, upgrades, best };
}

/** 复习「AI 判卷」 */
export function vReviewCheck(j: unknown): { correct: boolean; comment: string } {
  const o = obj(j);
  const comment = str(o, 'comment');
  if (typeof o.correct !== 'boolean' || !comment) throw new SchemaError('判卷结果不完整');
  return { correct: o.correct, comment };
}

export function vAltSolution(j: unknown): { normal: string; quick: string; saves: string; limits: string } {
  const o = obj(j);
  const quick = str(o, 'quick');
  if (!quick) throw new SchemaError('quick 为空');
  return { normal: str(o, 'normal', false), quick, saves: str(o, 'saves', false), limits: str(o, 'limits', false) };
}

export function vFlowCards(j: unknown): { cards: { cond: string; purpose: string; eq: string }[] } {
  const o = obj(j);
  if (!Array.isArray(o.cards)) throw new SchemaError('cards 应该是数组');
  const cards = o.cards
    .map((c) => (c && typeof c === 'object' ? (c as Record<string, unknown>) : {}))
    .map((c) => ({ cond: str(c, 'cond', false), purpose: str(c, 'purpose', false), eq: str(c, 'eq', false) }))
    .filter((c) => c.cond && c.purpose);
  if (!cards.length) throw new SchemaError('没有拆出卡片');
  return { cards: cards.slice(0, 10) };
}

export interface BioChainOut {
  points: { text: string; hit: boolean; note: string }[];
  rewrite: string;
}
export function vBioChain(j: unknown): BioChainOut {
  const o = obj(j);
  if (!Array.isArray(o.points)) throw new SchemaError('points 应该是数组');
  const points = o.points
    .map((p) => (p && typeof p === 'object' ? (p as Record<string, unknown>) : {}))
    .map((p) => ({ text: str(p, 'text', false), hit: p.hit === true || p.hit === 'true', note: str(p, 'note', false) }))
    .filter((p) => p.text);
  if (!points.length) throw new SchemaError('没有采分点');
  return { points: points.slice(0, 8), rewrite: str(o, 'rewrite', false) };
}

export interface DictationOut {
  transcript: string;
  correct: boolean;
  errors: { wrote: string; should: string; hint: string }[];
}
export function vDictation(j: unknown): DictationOut {
  const o = obj(j);
  const errors = Array.isArray(o.errors)
    ? o.errors
        .map((e) => (e && typeof e === 'object' ? (e as Record<string, unknown>) : {}))
        .map((e) => ({ wrote: str(e, 'wrote', false), should: str(e, 'should', false), hint: str(e, 'hint', false) }))
        .filter((e) => e.should || e.wrote)
    : [];
  return { transcript: str(o, 'transcript', false), correct: (o.correct === true || o.correct === 'true') && !errors.length, errors };
}

export function vGramCards(j: unknown): { cards: { sentence: string; hint: string; answer: string; rule: string }[] } {
  const o = obj(j);
  if (!Array.isArray(o.cards)) throw new SchemaError('cards 应该是数组');
  const cards = o.cards
    .map((c) => (c && typeof c === 'object' ? (c as Record<string, unknown>) : {}))
    .map((c) => ({ sentence: str(c, 'sentence', false), hint: str(c, 'hint', false), answer: str(c, 'answer', false), rule: str(c, 'rule', false) }))
    .filter((c) => c.sentence && c.answer);
  if (!cards.length) throw new SchemaError('没有拆出卡片');
  return { cards: cards.slice(0, 10) };
}
export function vBreakdown(j: unknown): { trunk: string; parts: { text: string; role: string }[]; translation: string } {
  const o = obj(j);
  const trunk = str(o, 'trunk');
  const parts = Array.isArray(o.parts)
    ? o.parts.map((p) => (p && typeof p === 'object' ? (p as Record<string, unknown>) : {})).map((p) => ({ text: str(p, 'text', false), role: str(p, 'role', false) })).filter((p) => p.text)
    : [];
  return { trunk, parts, translation: str(o, 'translation', false) };
}

export function vTriplet(j: unknown): { macro: string; micro: string; symbol: string } {
  const o = obj(j);
  const t = { macro: str(o, 'macro', false), micro: str(o, 'micro', false), symbol: str(o, 'symbol', false) };
  if (!t.macro || !t.micro || !t.symbol) throw new SchemaError('三栏没有写全');
  return t;
}

export interface RewriteCheck {
  fixed: boolean;
  newIssue: string;
  comment: string;
  better: string;
}
export function vRewriteCheck(j: unknown): RewriteCheck {
  const o = obj(j);
  const comment = str(o, 'comment');
  return { fixed: o.fixed === true || o.fixed === 'true', newIssue: str(o, 'new_issue', false), comment, better: str(o, 'better', false) };
}

export type SheetVerdict = '对' | '错' | '未作答' | '不确定';
export interface SheetQuestion {
  no: string;
  box: [number, number, number, number] | null;
  figures: [number, number, number, number][];
  stem: string;
  options: string[];
  mine: string;
  answer: string;
  keySource: '答案页' | 'AI';
  verdict: SheetVerdict;
  note: string;
}
const VERDICTS: SheetVerdict[] = ['对', '错', '未作答', '不确定'];
function box4(b: unknown): [number, number, number, number] | null {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  let [x1, y1, x2, y2] = (b as number[]).map((x) => Math.max(0, Math.min(1000, x)));
  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];
  return x2 - x1 < 10 || y2 - y1 < 10 ? null : [x1, y1, x2, y2];
}
/** 截图 Note 整理：markdown + 要裁出来的图 */
export function vNoteMd(j: unknown): { markdown: string; figures: { box: [number, number, number, number]; caption: string }[] } {
  const o = obj(j);
  const markdown = str(o, 'markdown');
  if (!markdown.trim()) throw new SchemaError('markdown 为空');
  const figures = (Array.isArray(o.figures) ? o.figures : [])
    .map((f) => (f && typeof f === 'object' ? (f as Record<string, unknown>) : {}))
    .map((f) => ({ box: box4(f.box), caption: str(f, 'caption', false) }))
    .filter((f): f is { box: [number, number, number, number]; caption: string } => !!f.box)
    .slice(0, 8);
  return { markdown, figures };
}
/** 整页批改的讲解：Markdown + 「错在哪」在照片上的位置（0–1000，相对这道题的裁图；没有就 null） */
export function vSheetExplain(j: unknown): { explain: string; highlight: [number, number, number, number] | null } {
  const o = obj(j);
  const explain = str(o, 'explain');
  if (!explain.trim()) throw new SchemaError('讲解为空');
  return { explain, highlight: box4(o.highlight) };
}
export function vSheet(j: unknown): SheetQuestion[] {
  const o = obj(j);
  if (!Array.isArray(o.questions)) throw new SchemaError('questions 应该是数组');
  const out = o.questions
    .map((q) => (q && typeof q === 'object' ? (q as Record<string, unknown>) : {}))
    .map((q, i): SheetQuestion => {
      const v = str(q, 'verdict', false) as SheetVerdict;
      return {
        no: str(q, 'no', false) || String(q.no ?? i + 1),
        box: box4(q.box),
        figures: (Array.isArray(q.figures) ? q.figures : []).map(box4).filter((b): b is [number, number, number, number] => !!b),
        stem: str(q, 'stem_markdown', false),
        options: strArr(q, 'options').map(stripOptionLabel),
        mine: str(q, 'mine', false),
        answer: str(q, 'answer', false),
        keySource: str(q, 'key_source', false) === '答案页' ? '答案页' : 'AI',
        verdict: VERDICTS.includes(v) ? v : '不确定',
        note: str(q, 'note', false),
      };
    })
    .filter((q) => q.stem || q.box);
  if (!out.length) throw new SchemaError('这一页没有找到题');
  return out.slice(0, 25);
}
