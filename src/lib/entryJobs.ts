/**
 * 录题时的 AI 诊断在后台跑（可能要几十秒），不挡保存：
 *  - 录题页还开着 → 结果直接填进草稿（预选结果、题型、课次、难度）；
 *  - 已经保存 → 写进数据库里的错题；
 *  - 都不是（正在保存的那一瞬间）→ 先暂存，保存完立刻补上。
 */
import { useSyncExternalStore } from 'react';
import { db } from './db';
import { causesAgree } from './causes';
export { causesAgree };
import { diagnoseAtEntry } from './ai';
import { explainError } from './llm';
import { getImageBlob, patchMistake } from './mistakes';
import type { Diagnosis, Mistake, WebSource } from './types';
import type { DiagnosisOut } from './schema';

type Apply = (x: Mistake) => Mistake;

const running = new Set<string>();
const errors = new Map<string, string>();
const sinks = new Map<string, (fn: Apply) => void>();
const stash = new Map<string, Apply>();
const saved = new Set<string>();
const subs = new Set<() => void>();
let version = 0;
const notify = () => {
  version++;
  subs.forEach((f) => f());
};

export function useEntryDiagnosis(id: string | undefined): { running: boolean; error?: string } {
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => version,
  );
  return { running: !!id && running.has(id), error: id ? errors.get(id) : undefined };
}

/** 录题页挂上草稿；如果诊断已经先回来了，立刻交给它 */
export function attachDraft(id: string, sink: (fn: Apply) => void) {
  sinks.set(id, sink);
  const s = stash.get(id);
  if (s) {
    stash.delete(id);
    sink(s);
  }
}
export function detachDraft(id: string) {
  sinks.delete(id);
}

/** 录题页保存后调用：把保存过程中回来的诊断补上 */
export async function afterSaved(id: string) {
  saved.add(id);
  const s = stash.get(id);
  if (s) {
    stash.delete(id);
    await patchMistake(id, s);
  }
}

/** 把诊断结果交给录题页草稿（打开着的话），或已保存的错题，或先存着等录题页挂上来 */
export async function deliver(id: string, fn: Apply) {
  const sink = sinks.get(id);
  if (sink) return sink(fn);
  const exists = await db.mistakes.get(id);
  if (exists || saved.has(id)) await patchMistake(id, fn);
  else stash.set(id, fn);
}

/** 诊断用的图：题目区域（含做题痕迹）+ 解答区域；没有裁剪过就用整张照片 */
export async function diagnosisImages(m: Mistake): Promise<Blob[]> {
  const ids = [m.images.stem || m.images.photos[0], m.images.mine].filter(Boolean) as string[];
  if (!ids.length) ids.push(...m.images.figures);
  const out: Blob[] = [];
  for (const id of ids) {
    const b = await getImageBlob(id);
    if (b) out.push(b);
  }
  return out;
}

/** 把模型输出变成存储用的 Diagnosis（录题时和复盘后共用） */
export function toDiagnosis(x: Mistake, out: DiagnosisOut, sources: WebSource[], extra: Partial<Diagnosis> = {}): Diagnosis {
  const mine = x.reflection?.causeCodes || [];
  return {
    errorStep: out.errorStep,
    causeCodes: out.causeCodes,
    agreesWithStudent: causesAgree(out.causeCodes, mine, out.agrees),
    reason: out.reason,
    hints: out.hints,
    fullSolution: out.solution,
    suspectAnswerKey: out.suspectAnswerKey,
    refute: out.refute,
    sources: x.subject === '生物' ? sources : undefined,
    hadAnswerKey: x.answerKey.status === '已录入',
    at: Date.now(),
    ...extra,
  };
}

export function withCore(x: Mistake, core: string, sources: WebSource[], keyStep?: string): Mistake['core'] {
  if (x.core?.status === '已确认' || !core) return x.core;
  return { sketch: x.core?.sketch, text: core, aiText: core, keyStep, sources: x.subject === '生物' ? sources : undefined, status: '待确认' };
}

type EntryResult = Awaited<ReturnType<typeof diagnoseAtEntry>>;
/** 把录题诊断的结果填进错题：学生自己改过的字段（touched）不覆盖 */
export function applyEntryDiagnosis(x: Mistake, r: EntryResult): Mistake {
  const { out, sources } = r;
  const t = new Set(x.touched || []);
  return {
    ...x,
    outcome: !t.has('outcome') && out.outcome ? out.outcome : x.outcome,
    questionTypeId: !t.has('type') && r.questionTypeId ? r.questionTypeId : x.questionTypeId,
    nodeIds: !t.has('nodes') && r.nodeIds.length ? r.nodeIds : x.nodeIds,
    difficulty: !t.has('difficulty') && out.tag.difficulty ? out.tag.difficulty : x.difficulty,
    myChoice: !t.has('mine') && !x.myChoice?.length && x.stem.options?.length && out.mine.length ? out.mine.filter((l) => l.charCodeAt(0) - 65 < x.stem.options!.length) : x.myChoice,
    diagnosis: toDiagnosis(x, out, sources, { atEntry: true, aiAnswer: out.answer || undefined }),
    hintLevelViewed: 0,
    core: withCore(x, out.core, sources, out.keyStep),
  };
}

/** 开始录题诊断。m 是当时的草稿（题干、解答已经转写好） */
export function startEntryDiagnosis(m: Mistake) {
  const id = m.id;
  if (running.has(id)) return;
  running.add(id);
  errors.delete(id);
  notify();
  (async () => {
    try {
      const r = await diagnoseAtEntry(m, await diagnosisImages(m));
      await deliver(id, (x) => applyEntryDiagnosis(x, r));
    } catch (e) {
      errors.set(id, explainError(e));
    } finally {
      running.delete(id);
      notify();
    }
  })();
}
