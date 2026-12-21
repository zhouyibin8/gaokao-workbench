/**
 * Phase 1 的 AI 任务。每个任务：拼 prompt → 调用 → 取 JSON → 校验；格式不对自动重试 1 次。
 */
import { chat, LlmError, type ChatMessage, type ContentPart, type WebSourceRef } from './llm';
import type { Role } from './settings';
import { extractJSON } from './jsonExtract';
import { blobToDataURL } from './image';
import { SchemaError, vAnswer, vCore, vDiagnosis, vQuestion, vSolve, vTag, vText, vVariant, type DiagnosisOut } from './schema';
import { answersMatch } from './answer';
import { causesFor } from './causes';
import { CURRICULA, isReleased, pathOf } from './curriculum';
import qtypes from '../../data/curriculum/question-types.json';
import type { Mistake, Variant, WebSource } from './types';
import * as PQ from '../prompts/vision-question';
import * as PH from '../prompts/vision-handwriting';
import * as PA from '../prompts/vision-answer';
import * as PT from '../prompts/tag';
import * as PD from '../prompts/diagnose';
import * as PC from '../prompts/core';
import * as PV from '../prompts/variant';

interface CallOpts {
  role: Role;
  purpose: string;
  system: string;
  user: string | ContentPart[];
  webSearch?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (chars: number) => void;
}

/** 生物联网搜索时关闭深度思考（普通搜索，省 token） */
const SEARCH_EXTRA = { thinking: { type: 'disabled' } };

async function callJSON<T>(o: CallOpts, validate: (j: unknown) => T): Promise<{ value: T; sources: WebSource[] }> {
  const messages: ChatMessage[] = [
    { role: 'system', content: o.system },
    { role: 'user', content: o.user },
  ];
  let lastErr = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await chat({
      role: o.role,
      purpose: o.purpose,
      messages,
      timeoutMs: o.timeoutMs,
      signal: o.signal,
      webSearch: o.webSearch,
      extra: o.webSearch ? SEARCH_EXTRA : undefined,
      onDelta: (t) => o.onProgress?.(t.length),
    });
    const j = extractJSON(r.text);
    try {
      if (!j.ok) throw new SchemaError(j.error);
      const sources = mergeSources(r.citations, r.searched);
      return { value: validate(j.value), sources };
    } catch (e) {
      if (!(e instanceof SchemaError)) throw e;
      lastErr = e.message;
    }
  }
  throw new LlmError('parse', `模型输出格式不对：${lastErr}`);
}

/** 先放回答真正引用的网页，再补几条搜到的 */
function mergeSources(cited: WebSourceRef[], searched: WebSourceRef[]): WebSource[] {
  const out = [...cited];
  for (const s of searched) if (out.length < 6 && !out.some((x) => x.url === s.url)) out.push(s);
  return out.slice(0, 8);
}

async function img(b: Blob): Promise<ContentPart> {
  return { type: 'image_url', image_url: { url: await blobToDataURL(b) } };
}

export function recognizeQuestion(photo: Blob, signal?: AbortSignal) {
  return img(photo).then((p) =>
    callJSON({ role: 'vision', purpose: '录题·识别题目', system: PQ.SYSTEM, user: [p, { type: 'text', text: PQ.USER }], signal }, vQuestion).then((r) => r.value),
  );
}

export async function transcribeHandwriting(b: Blob, signal?: AbortSignal): Promise<string> {
  const p = await img(b);
  return (await callJSON({ role: 'vision', purpose: '录题·手写解答', system: PH.SYSTEM, user: [p, { type: 'text', text: PH.USER }], signal }, vText)).value;
}

/** 答案页上通常有很多题，附上题干开头帮模型找到是哪一道 */
export async function transcribeAnswer(b: Blob, stemHint: string, signal?: AbortSignal) {
  const p = await img(b);
  const hint = stemHint.trim() ? `${PA.USER}题目开头：${stemHint.trim().slice(0, 60)}` : PA.USER;
  return (await callJSON({ role: 'vision', purpose: '录题·答案', system: PA.SYSTEM, user: [p, { type: 'text', text: hint }], signal }, vAnswer)).value;
}

/** 自动标注的候选：该科目已上过的课程节点（第 3 层及以下），以及题型 */
export function tagCandidates(subject: Mistake['subject']) {
  const nodes = CURRICULA.find((c) => c.subject === subject)?.nodes || [];
  const cands = nodes.filter((n) => n.depth >= 3 && isReleased(n));
  const types = (qtypes as { types: { id: string; subject: string; name: string }[] }).types.filter((t) => t.subject === subject);
  return {
    nodes: cands,
    types,
    nodeLines: cands.map((n, i) => `${i} ${pathOf(nodes, n.id).slice(1).join('›')}`).join('\n'),
    typeLines: types.map((t, i) => `${i} ${t.name}`).join('\n'),
  };
}

function stemText(m: Pick<Mistake, 'stem'>): string {
  const opts = m.stem.options?.length ? '\n' + m.stem.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n') : '';
  return m.stem.markdown + opts;
}

export async function autoTag(m: Mistake, signal?: AbortSignal) {
  const c = tagCandidates(m.subject);
  if (!c.nodes.length) return { nodeIds: [], questionTypeId: undefined, difficulty: undefined };
  const { value } = await callJSON(
    { role: 'fast', purpose: '录题·自动标注', system: PT.system(m.subject, c.nodeLines, c.typeLines), user: stemText(m), signal },
    (j) => vTag(j, c.nodes.length, c.types.length),
  );
  return {
    nodeIds: value.nodes.map((i) => c.nodes[i].id),
    questionTypeId: value.type !== null ? c.types[value.type].id : undefined,
    difficulty: value.difficulty ?? undefined,
  };
}

function answerKeyText(m: Mistake): string {
  if (m.answerKey.status === '稍后补') return '（暂无标准答案）';
  const parts = [];
  if (m.answerKey.choice?.length) parts.push(m.answerKey.choice.join(''));
  if (m.answerKey.markdown) parts.push(m.answerKey.markdown);
  return parts.join('\n') || '（暂无标准答案）';
}

function causeListText(subject: Mistake['subject']): string {
  return causesFor(subject)
    .flatMap((g) => g.items.map((i) => `${i.code}${i.name}`))
    .join('；');
}

export async function diagnose(
  m: Mistake,
  figures: Blob[],
  opts: { signal?: AbortSignal; onProgress?: (n: number) => void } = {},
): Promise<{ out: DiagnosisOut; sources: WebSource[] }> {
  const text = [
    `【题目】\n${stemText(m)}`,
    `【标准答案】\n${answerKeyText(m)}`,
    `【学生解答】\n${m.myAnswerText?.trim() || '未作答'}`,
    `【结果】${m.outcome}`,
    `【学生自己选的错因】${(m.reflection?.causeCodes || []).join('、') || '无'}；反思：${m.reflection?.nextTime || '无'}`,
  ].join('\n');
  const parts: ContentPart[] = [];
  for (const f of figures) parts.push(await img(f));
  parts.push({ type: 'text', text });
  const bio = m.subject === '生物';
  const { value, sources } = await callJSON(
    {
      role: 'reasoning',
      purpose: bio ? '诊断（联网）' : '诊断',
      system: PD.system(m.subject, causeListText(m.subject)),
      user: figures.length ? parts : text,
      webSearch: bio,
      timeoutMs: 180000,
      ...opts,
    },
    vDiagnosis,
  );
  return { out: value, sources };
}

export async function redraftCore(m: Mistake, signal?: AbortSignal): Promise<{ text: string; sources: WebSource[] }> {
  const user = [`【题目】\n${stemText(m)}`, `【答案】\n${answerKeyText(m)}`, m.diagnosis ? `【解析】\n${m.diagnosis.fullSolution}` : ''].join('\n');
  const bio = m.subject === '生物';
  const { value, sources } = await callJSON(
    { role: 'fast', purpose: bio ? '核心一句话（联网）' : '核心一句话', system: PC.system(m.subject), user, webSearch: bio, timeoutMs: 120000, signal },
    vCore,
  );
  return { text: value, sources };
}

/**
 * 生成变式题并独立校验：生成 → 另开一次调用只给新题求解 → 标准化比对。
 * 不一致就重来，最多 3 次；仍不一致返回 null（本题暂不生成变式）。
 */
export async function makeVariant(
  m: Mistake,
  opts: { signal?: AbortSignal; onStatus?: (s: string) => void } = {},
): Promise<Variant | null> {
  const core = m.core?.status === '已确认' ? m.core.text : m.core?.text || '';
  const user = [`【核心一句话】${core || '（无）'}`, `【原题】\n${stemText(m)}`, `【原题答案】\n${answerKeyText(m)}`].join('\n');
  for (let attempt = 1; attempt <= 3; attempt++) {
    opts.onStatus?.(`第 ${attempt} 次：出题中…`);
    const { value: v } = await callJSON(
      { role: 'reasoning', purpose: '变式·生成', system: PV.generate(m.subject), user, timeoutMs: 180000, signal: opts.signal },
      vVariant,
    );
    opts.onStatus?.(`第 ${attempt} 次：独立校验答案…`);
    const q = v.stem + (v.options.length ? '\n' + v.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n') : '');
    const { value: solved } = await callJSON(
      { role: 'reasoning', purpose: '变式·校验', system: PV.solve(m.subject), user: q, timeoutMs: 180000, signal: opts.signal },
      vSolve,
    );
    if (answersMatch(v.answer, solved)) {
      return { stem: v.stem, options: v.options.length ? v.options : undefined, answer: v.answer, solution: v.solution, changed: v.changed, verified: true, createdAt: Date.now() };
    }
  }
  return null;
}
