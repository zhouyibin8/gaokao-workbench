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
  };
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
