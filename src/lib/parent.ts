import { IMAGE_DETACHMENTS_KEY } from './imageLinks';
import { getNoteVariants, NOTE_VARIANTS_KEY, type PracticeSource } from './noteVariants';
import {answerOrigin} from '../lib/entryAnswers';
/**
 * 家长后台：Berry 在自己的手机 / 电脑上看妹妹的全部错题和 Notes，出变式题、打印、发回 iPad。
 *
 * 数据怎么走（都在 Berry 的私有仓库，不经过别的服务器）：
 * - iPad → 仓库：原来就有的自动同步（文字 sync/workbench-data.json.gz）+ 图片 sync/images/；
 * - 仓库 → 家长设备：「拉取最新」把同步文件装进本机（家长设备只读，不往回传数据，不会覆盖 iPad）；
 * - 家长设备 → 仓库 → iPad：看过、改好的变式题写进 parent/outbox.json，iPad 下次同步时加进那道题的变式，
 *   「待变式验证」复习时就做这道题。
 * - 用 Claude 出题：① 复制一段「错题 + 笔记 + 出题要求」给 claude.ai，结果贴回来；
 *   ② 把完整知识库（全部错题 + 全部 Notes）写成 Markdown 放进仓库 kb/，Claude 项目 / Claude Code 直接读，
 *   出的题按约定格式写到 parent/claude/*.json，这里一键导入。
 */
import { db } from './db';
import { causeName } from './causes';
import { kbEntries, kbGroups, mistakeNoteId, mistakeTitle, placeOf } from './kb';
import { putRepoFile } from './reports';
import { getRepoJSON, listRepoDir, putRepoFiles } from './repo';
import { fetchSnapshot, protectRemovedCaptures, restoreSnapshot } from './sync';
import { isParentDevice } from './device';
import { fetchRemoteImage, imagePath, resetRemoteImages } from './imageSync';
import { vVariant } from './schema';
import { VARIANT_CORE } from '../prompts/variant';
import { getTbSource } from './textbook';
import type { Mistake, Note, NoteSubject, Variant, VariantSource } from './types';

export const OUTBOX_PATH = 'parent/outbox.json';
export const CLAUDE_DIR = 'parent/claude';
export const KB_DIR = 'kb';
export const DRAFTS_KEY = 'parentDrafts';
/** 家长上传的变式配图在 images 表里的 mistakeId */
export const PARENT_IMG = '_parent';
export const PARENT_KEY = 'parentState';
const OUTBOX_APPLIED = 'outboxApplied';
const OUTBOX_FORMAT = 'gaokao-parent-outbox';
export const VARIANTS_FORMAT = 'gaokao-variants';

export interface VariantDraft {
  requestId?: string;
  id: string;
  mistakeId?: string;
  groupId?: string;
  sources?: PracticeSource[];
  stem: string;
  options?: string[];
  answer: string;
  solution: string;
  changed?: string;
  /** 配图（images 表 id）：家长上传的存成 mistakeId '_parent'，也可以直接用原题的图 */
  figures?: string[];
  source: Exclude<VariantSource, 'AI'>;
  /** DeepSeek 出的题经过了独立校验；Claude / 手写的靠家长自己看 */
  checked: boolean;
  /** 出题时的要求（比如「难一点」） */
  ask?: string;
  createdAt: number;
  sentAt?: number;
  /** 打印选中 */
  pick?: boolean;
}
export interface ParentState {
  pulledAt?: number;
  /** 拉到的数据是 iPad 什么时候存的 */
  savedAt?: number;
  /** 已经导入过的 parent/claude 文件（文件名 → sha） */
  imported?: Record<string, string>;
  kbAt?: number;
}
export interface OutboxItem {
  id: string;
  mistakeId?: string;
  groupId?: string;
  requestId?: string;
  sources?: PracticeSource[];
  variant: Variant;
  sentAt: number;
  /** 发过以后又改了再发：版本号变了，iPad 就用新的替换 */
  rev?: number;
}
interface Outbox {
  format: typeof OUTBOX_FORMAT;
  version: 1;
  items: OutboxItem[];
  /** 家长删掉的题（发过的也删）：iPad 上对应的变式拿掉 */
  removed?: string[];
}
const emptyBox = (): Outbox => ({ format: OUTBOX_FORMAT, version: 1, items: [], removed: [] });
const appliedKey = (x: Pick<OutboxItem, 'id' | 'rev'>) => `${x.id}:${x.rev || 0}`;

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function getParentState(): Promise<ParentState> {
  return ((await db.kv.get(PARENT_KEY))?.value as ParentState | undefined) || {};
}
async function setParentState(p: Partial<ParentState>) {
  await db.kv.put({ key: PARENT_KEY, value: { ...(await getParentState()), ...p } });
}
export async function getDrafts(): Promise<VariantDraft[]> {
  return ((await db.kv.get(DRAFTS_KEY))?.value as VariantDraft[] | undefined) || [];
}
export async function saveDrafts(ds: VariantDraft[]) {
  await db.kv.put({ key: DRAFTS_KEY, value: ds });
}
export async function addDrafts(ds: Omit<VariantDraft, 'id' | 'createdAt'>[]): Promise<VariantDraft[]> {
  const now = Date.now();
  const add = ds.map((d, i) => ({ ...d, id: uid(), createdAt: now + i }));
  await saveDrafts([...(await getDrafts()), ...add]);
  return add;
}
export async function patchDraft(id: string, p: Partial<VariantDraft> | null) {
  const ds = await getDrafts();
  await saveDrafts(p === null ? ds.filter((d) => d.id !== id) : ds.map((d) => (d.id === id ? { ...d, ...p } : d)));
}

// ---------------- 拉取（家长设备） ----------------
/** 把 iPad 最新同步的文字数据装进本机（替换本机的错题、Notes 等；草稿、Key、token 不动） */
let pulling=false;
export async function pullMirror(f: typeof fetch = fetch) {
  if(pulling)throw Error('正在拉取，请稍候');
  pulling=true;
  try{return await loadMirror(f)}finally{pulling=false}
}
async function loadMirror(f:typeof fetch) {
  if(!isParentDevice()) throw Error('仅限家长设备拉取');
  const snap = await protectRemovedCaptures(await fetchSnapshot(f));
  if(!isParentDevice()||snap.version!==1||!Number.isFinite(snap.savedAt))throw Error("设备或同步版本不符");
  const previous = await getParentState();
  if (snap.savedAt < (previous.savedAt || 0)) throw Error('仓库快照较旧，请核对学生上传时间');
  if (snap.savedAt === previous.savedAt) {
    await setParentState({ pulledAt: Date.now() });
    return { cleared: 0, mistakes: snap.mistakes.length, notes: snap.notes.length, vocab: snap.vocab.length, essays: snap.essays.length, savedAt: snap.savedAt };
  }
  const r = await restoreSnapshot(snap);
  resetRemoteImages();
  const cleared=await db.transaction('rw',db.images,db.kv,async()=>{
    const refs=JSON.stringify([{...snap,removedImages:undefined,kv:snap.kv.filter(r=>r.key!=='imageSync' && r.key!=='capture-tombstones' && r.key!==IMAGE_DETACHMENTS_KEY)},await getDrafts(),await db.kv.get('addDraft')]);
    const stale=(await db.images.where('mistakeId').equals('_remote').primaryKeys()).filter(id=>!refs.includes(id));
    await db.images.bulkDelete(stale);
    return stale.length;
  });
  await setParentState({ pulledAt: Date.now(), savedAt: snap.savedAt });
  return { ...r, cleared, notes: snap.notes.length, savedAt: snap.savedAt };
}

// ---------------- 发回 iPad ----------------
export function draftToVariant(d: VariantDraft): Variant {
  return { stem: d.stem, options: d.options?.length ? d.options : undefined, figures: d.figures?.length ? d.figures : undefined, answer: d.answer, solution: d.solution, changed: d.changed || '', verified: true, createdAt: d.createdAt, source: d.source, pid: d.id };
}
export async function sendDrafts(ds: VariantDraft[], f: typeof fetch = fetch): Promise<number> {
  if (!ds.length) return 0;
  const cur = (await getRepoJSON<Outbox>(OUTBOX_PATH, f)) || emptyBox();
  const byId = new Map(cur.items.map((x) => [x.id, x]));
  const now = Date.now();
  // 新的发过去；发过又改了（sentAt 被清掉）的换成新版本
  const add = ds.filter((d) => !byId.has(d.id) || !d.sentAt).map((d) => ({ id: d.id, ...(d.sources ? { groupId: d.groupId, requestId: d.requestId, sources: d.sources } : { mistakeId: d.mistakeId }), variant: draftToVariant(d), sentAt: now, rev: byId.has(d.id) ? now : undefined }));
  if (!add.length) return 0;
  // 家长上传的配图先传到仓库（原题的图 iPad 本来就有）
  const figIds = [...new Set(ds.filter((d) => add.some((x) => x.id === d.id)).flatMap((d) => d.figures || []))];
  const mine = (await db.images.bulkGet(figIds)).filter((r): r is NonNullable<typeof r> => !!r && r.mistakeId === PARENT_IMG);
  if (mine.length) await putRepoFiles(await Promise.all(mine.map(async (r) => ({ path: imagePath(r.id, r.blob.type), bytes: new Uint8Array(await r.blob.arrayBuffer()) }))), `家长后台：变式配图 ${mine.length} 张`, f);
  const ids = new Set(add.map((x) => x.id));
  // 只留最近 300 条（iPad 早就收过的旧题不用一直留着）
  const next: Outbox = { ...cur, items: [...cur.items.filter((x) => !ids.has(x.id)), ...add].slice(-300), removed: (cur.removed || []).filter((x) => !ids.has(x)) };
  await putRepoFile(OUTBOX_PATH, JSON.stringify(next, null, 1), `家长后台：发 ${add.length} 道变式题`, f);
  const sent = new Set(ds.map((d) => d.id));
  await saveDrafts((await getDrafts()).map((d) => (sent.has(d.id) ? { ...d, sentAt: d.sentAt || now } : d)));
  return add.length;
}

/** 家长删掉已经发过的题：从 outbox 拿掉，记进 removed，iPad 下次同步时删掉 */
export async function retractSent(ids: string[], f: typeof fetch = fetch): Promise<void> {
  if (!ids.length) return;
  const cur = (await getRepoJSON<Outbox>(OUTBOX_PATH, f)) || emptyBox();
  const del = new Set(ids);
  const next: Outbox = { ...cur, items: cur.items.filter((x) => !del.has(x.id)), removed: [...new Set([...(cur.removed || []), ...ids])].slice(-500) };
  await putRepoFile(OUTBOX_PATH, JSON.stringify(next, null, 1), `家长后台：删 ${ids.length} 道变式题`, f);
}

/**
 * iPad：把家长发来的变式题加进对应错题（同步时调用）；家长改过的换成新版本；家长删掉的拿掉。
 * 加过的记下来：学生删掉（比如标了「题目疑有误」）以后不会又加回来。返回有变动的题数。
 */
export async function applyOutbox(f: typeof fetch = fetch): Promise<number> {
  if (isParentDevice() || !(await getTbSource()).token) return 0;
  const box = await getRepoJSON<Outbox>(OUTBOX_PATH, f);
  if (!box?.items?.length && !box?.removed?.length) return 0;
  const applied = new Set(((await db.kv.get(OUTBOX_APPLIED))?.value as string[] | undefined) || []);
  // 旧版本只记了 id
  const done = (x: OutboxItem) => applied.has(appliedKey(x)) || (!x.rev && applied.has(x.id));
  const todo = box.items.filter((x) => !done(x));
  const removed = new Set(box.removed || []);
  let n = 0;
  await db.transaction('rw', db.mistakes, db.kv, db.notes, async () => {
    const noteItems = new Map((await getNoteVariants()).map(v => [v.pid, v]));
    let changedNotes = false;
    for (const it of todo) {
      if (removed.has(it.id)) continue;
      if (it.sources?.length && it.groupId && !it.mistakeId) {
        const previous = noteItems.get(it.id);
        noteItems.set(it.id, {
          ...previous, ...it.variant, receivedAt: previous?.receivedAt || it.sentAt, pid: it.id, groupId: it.groupId, requestId: it.requestId, sources: it.sources, subject: it.sources[0].subject,
        });
        applied.add(appliedKey(it));
        changedNotes = true;
        n++;
        continue;
      }
      if (!it.mistakeId || it.sources) continue;
      const m = await db.mistakes.get(it.mistakeId);
      applied.add(appliedKey(it));
      if (!m || m.deletedAt) continue;
      const v = { ...it.variant, receivedAt: m.variants.find(x => x.pid === it.id)?.receivedAt || it.sentAt, pid: it.id };
      const has = m.variants.some((x) => x.pid === it.id);
      if (has && !it.rev) continue;
      const variants = has ? m.variants.map((x) => (x.pid === it.id ? v : x)) : [...m.variants, v];
      await db.mistakes.put({ ...m, variants, variantSkipped: false, updatedAt: Date.now() });
      n++;
    }
    if (removed.size) {
      for (const id of removed) if (noteItems.delete(id)) { changedNotes = true; n++; }
      const hit = (await db.mistakes.toArray()).filter((m) => m.variants.some((v) => v.pid && removed.has(v.pid)));
      for (const m of hit) {
        await db.mistakes.put({ ...m, variants: m.variants.filter((v) => !v.pid || !removed.has(v.pid)), updatedAt: Date.now() });
        n++;
      }
    }
    if (changedNotes) await db.kv.put({ key: NOTE_VARIANTS_KEY, value: [...noteItems.values()] });
    if (todo.length) await db.kv.put({ key: OUTBOX_APPLIED, value: [...applied] });
  });
  // 变式的配图本机没有就从仓库下载（这次没下成的下次同步再试）
  const figs = [...new Set((await db.mistakes.toArray()).flatMap((m) => m.variants.filter((v) => v.pid).flatMap((v) => v.figures || [])))];
  for (const row of await getNoteVariants()) for (const figure of row.figures || []) if (!figs.includes(figure)) figs.push(figure);
  const have = await db.images.bulkGet(figs);
  await Promise.all(figs.filter((_, i) => !have[i]).map((id) => fetchRemoteImage(id, f)));
  return n;
}

// ---------------- 给 Claude 的材料 ----------------
/** 笔记里的图片、原截图链接换成文字占位（Claude 看不到本机图片） */
function mdForClaude(md: string, img: (id: string) => string): string {
  return md
    .replace(/!\[([^\]]*)\]\(img:([\w-]+)\)/g, (_, alt, id) => img(id) + (alt ? `（${alt}）` : ''))
    .replace(/\[[^\]]*\]\(#orig:[^)]*\)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const LETTERS = 'ABCDEFGH';
function optionLines(opts?: string[]) {
  return opts?.length ? opts.map((o, i) => `${LETTERS[i]}. ${o}`).join('\n') : '';
}
function answerText(m: Mistake) {
  if (m.answerKey.status === '稍后补') return '（还没录答案）';
  return [m.answerKey.choice?.join(''), m.answerKey.markdown].filter(Boolean).join('\n') || '（还没录答案）';
}
export interface BlockOpts {
  /** 图片怎么写：chat = 「[图]」；repo = 仓库里的路径 */
  images: 'chat' | 'repo';
  /** 带完整解析（知识库要；出题材料可以不要，省篇幅） */
  solution?: boolean;
}
/** 一道错题 → Markdown（题目、答案、错因、核心一句话、她自己的笔记） */
export function mistakeBlock(m: Mistake, note: Note | undefined, o: BlockOpts): string {
  const img = (id: string) => (o.images === 'repo' ? `[图片 sync/images/${id}.*]` : '[图片]');
  const p = placeOf(m.subject, m.nodeIds[0]);
  const figs = m.images.figures.length || /\[图\s*\d+\]/.test(m.stem.markdown);
  const out = [
    `### ${mistakeTitle(m)}`,
    `- ID：\`${m.id}\``,
    `- ${m.subject} · ${[p.title, p.detail].filter(Boolean).join(' › ') || '没挂知识点'} · ${m.source.kind} ${m.source.date} · ${m.outcome} · ${m.status}${m.difficulty ? ` · 难度 ${m.difficulty}` : ''}`,
    '',
    '**题目**' + (figs ? (o.images === 'repo' ? `（有配图：${m.images.figures.map((x) => `sync/images/${x}.*`).join('、') || '见原题照片'}）` : '（原题有配图，这里看不到图）') : ''),
    '',
    mdForClaude(m.stem.markdown, img),
  ];
  const ol = optionLines(m.stem.options);
  if (ol) out.push('', ol);
  out.push('', `**标准答案**（${answerOrigin(m.answerKey)}）：${answerText(m)}`);
  if (m.myChoice?.length || m.myAnswerText) out.push(`**她当时的答案**：${[m.myChoice?.join(''), m.myAnswerText].filter(Boolean).join(' ')}`);
  const marked = Object.entries(m.understanding || {});
  if (marked.length) out.push('**学生明确标记**：' + marked.map(([scope, label]) => scope + '（' + label + '）').join('、'));
  if (m.reflection?.causeCodes.length) out.push(`**错因**：${m.reflection.causeCodes.map(causeName).join('、')}`);
  if (m.reflection?.nextTime) out.push(`**她的总结**：${m.reflection.nextTime}`);
  if (m.core?.text) out.push(`**核心一句话**${m.core.status === '待确认' ? '（还没确认）' : ''}：${m.core.text}`);
  if (m.core?.keyStep) out.push(`**关键第一步**：${m.core.keyStep}`);
  if (o.solution && m.diagnosis?.fullSolution) out.push('', '**解析**', '', mdForClaude(m.diagnosis.fullSolution, img));
  if (note?.markdown.trim()) out.push('', '**她的笔记**', '', mdForClaude(note.markdown, img));
  const vs = m.variants.length;
  if (vs) out.push('', `（已经出过 ${vs} 道变式，最近一道：${m.variants[vs - 1].stem.replace(/\s+/g, ' ').slice(0, 80)}…）`);
  return out.join('\n');
}
function ownNoteBlock(n: Note, o: BlockOpts): string {
  const p = placeOf(n.subject, n.nodeId);
  const img = (id: string) => (o.images === 'repo' ? `[图片 sync/images/${id}.*]` : '[图片]');
  return [`### ${n.title}`, `- ${n.subject} · ${[p.title, p.detail].filter(Boolean).join(' › ') || n.category}`, '', mdForClaude(n.markdown, img)].join('\n');
}

export const FORMAT_SPEC = `只输出一个 \`\`\`json 代码块，格式：
\`\`\`json
{"format":"${VARIANTS_FORMAT}","items":[
  {"mistakeId":"原题的 ID，原样照抄","stem":"题干（Markdown，公式用 $LaTeX$，化学式 $\\\\ce{...}$）","options":["选择题 4 个选项，不带 A.","…"],"answer":"最简最终答案（选择题只写字母）","solution":"简洁解析","changed":"一句话：原题用什么情境考什么 → 新题换成什么情境、什么问法"}
]}
\`\`\`
不是选择题就不要 options。`;

export function variantRules(perQ: number, ask: string, flexible=false) {
  return [
    flexible ? `- 每道错题建议 ${perQ} 道，总量和题型按家长要求，可跨题型，允许跳过。` : `- 每道错题出 ${perQ} 道变式，考原题实际体现的考点和方法，参考学生作答、解析及笔记；核心句有内容才用。${perQ > 1 ? '几道之间情境也要互不相同。' : ''}`,
    VARIANT_CORE,
    '- 自己独立再解一遍确认答案对，不确定的不要出。',
    '- 原题有配图的：不能依赖原图，需要图就改成文字描述的情境。',
    flexible ? '' : '- 原题是选择题就出选择题。',
    '- 针对她的错因和笔记里写的易错点设计，让她这次能检验自己是不是真的会了。',
    ask.trim() ? `- 家长的要求：${ask.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** 复制给 claude.ai 的一整段：说明 + 出题要求 + 所选错题 + 同专题的 Notes */
export function claudeBrief(sel: Mistake[], notes: Note[], o: { perQ: number; ask: string }): string {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const topics = new Set(sel.map((m) => `${m.subject}|${placeOf(m.subject, m.nodeIds[0]).key}`));
  const related = notes.filter((n) => !n.mistakeId && n.markdown.trim() && topics.has(`${n.subject}|${placeOf(n.subject, n.nodeId).key}`));
  return [
    '# 帮我给妹妹出变式题',
    '',
    '妹妹：江西高二，选科物理 / 化学 / 生物，2028 年高考，主要跟网课学。下面是她的错题（含她自己写的笔记、核心一句话、错因），后面是相关专题她自己整理的 Notes。',
    '',
    '## 要求',
    '',
    variantRules(o.perQ, o.ask),
    '',
    '## 输出格式',
    '',
    FORMAT_SPEC,
    '',
    `## 错题（${sel.length} 道）`,
    '',
    sel.map((m) => mistakeBlock(m, byId.get(mistakeNoteId(m.id)), { images: 'chat' })).join('\n\n---\n\n'),
    ...(related.length ? ['', `## 相关 Notes（${related.length} 篇）`, '', related.map((n) => ownNoteBlock(n, { images: 'chat' })).join('\n\n---\n\n')] : []),
  ].join('\n');
}

const SUBJECTS: NoteSubject[] = ['数学', '物理', '化学', '生物', '英语', '语文'];
/**
 * 完整知识库：每科一个文件，按知识结构分组，全部错题（不管有没有写笔记）+ 全部自己的 Notes。
 * images：chat = 单独下载给 claude.ai；repo = 放进仓库（图片写仓库路径）
 */
export function kbFiles(mistakes: Mistake[], notes: Note[], images: 'chat' | 'repo'): { name: string; text: string }[] {
  const o: BlockOpts = { images, solution: true };
  const out: { name: string; text: string }[] = [];
  const byId = new Map(notes.map((n) => [n.id, n]));
  for (const sub of SUBJECTS) {
    const ms = mistakes.filter((m) => !m.deletedAt && !m.microOf && m.subject === sub);
    const entries = kbEntries(notes, mistakes, sub);
    // kbEntries 只收写过一句话或笔记的错题；知识库要全部错题
    const listed = new Set(entries.filter((e) => e.m).map((e) => e.m!.id));
    for (const m of ms) if (!listed.has(m.id)) entries.push({ note: { id: mistakeNoteId(m.id), subject: sub, category: '错题', title: mistakeTitle(m), markdown: '', status: '已修改', createdAt: m.createdAt, updatedAt: m.updatedAt, nodeId: m.nodeIds[0], mistakeId: m.id }, m, virtual: true });
    if (!entries.length) continue;
    const groups = kbGroups(entries, sub);
    const body = groups.map((g) => [`## ${g.title}`, '', g.items.map(({ e }) => (e.m ? mistakeBlock(e.m, byId.get(mistakeNoteId(e.m.id)), o) : ownNoteBlock(e.note, o))).join('\n\n---\n\n')].join('\n'));
    const own = entries.filter((e) => !e.m).length;
    out.push({ name: `${sub}.md`, text: [`# ${sub} · 错题和 Notes`, '', `${ms.length} 道错题、${own} 篇自己整理的 Notes，按知识结构分组。`, '', ...body].join('\n\n') });
  }
  return out;
}
export function kbReadme(stamp: string): string {
  return [
    '# 妹妹的知识库（自动生成，别手改）',
    '',
    `生成时间：${stamp}。由「高考学习工作台 · 家长后台」写入；内容来自 iPad 同步的数据（sync/workbench-data.json.gz）。`,
    '每科一个文件：全部错题（题目、答案、错因、核心一句话、解析、她的笔记）+ 她自己整理的 Notes，按知识结构分组。',
    '',
    '## 出变式题',
    '',
    variantRules(1, ''),
    '',
    `出好的题写成一个 JSON 文件放到 \`${CLAUDE_DIR}/\`（文件名随意，比如 \`${CLAUDE_DIR}/2026-12-23-数列.json\`），家长后台点「从仓库导入」就能看到。`,
    '',
    FORMAT_SPEC.replace('只输出一个 ```json 代码块，格式：', '文件内容格式：'),
    '',
    '这个仓库是私有的：课本和妹妹的作业照片都不要公开或分享。',
  ].join('\n');
}
/** 家长后台：把知识库写进仓库 kb/（一次提交） */
export async function pushKb(f: typeof fetch = fetch): Promise<number> {
  const [ms, ns] = await Promise.all([db.mistakes.toArray(), db.notes.toArray()]);
  const files = kbFiles(ms, ns, 'repo');
  const te = new TextEncoder();
  const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
  await putRepoFiles([...files.map((x) => ({ path: `${KB_DIR}/${x.name}`, bytes: te.encode(x.text) })), { path: `${KB_DIR}/README.md`, bytes: te.encode(kbReadme(stamp)) }], `知识库 · ${ms.filter((m) => !m.deletedAt).length} 题`, f);
  await setParentState({ kbAt: Date.now() });
  return files.length;
}

// ---------------- 导入 Claude 出的题 ----------------
export interface ParsedVariants {
  ok: Omit<VariantDraft, 'id' | 'createdAt'>[];
  /** 没认出来的（ID 对不上、缺题干或答案） */
  bad: string[];
}
/** 认 Claude 回答里的 JSON：```json 代码块或者整段就是 JSON；items 数组或者直接一个数组 */
export function parseVariants(text: string, known: Set<string>, source: VariantDraft['source'] = 'Claude'): ParsedVariants {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((x) => x[1]);
  if (!blocks.length) blocks.push(text.slice(Math.max(0, Math.min(...['{', '['].map((c) => (text.indexOf(c) < 0 ? Infinity : text.indexOf(c)))))));
  const out: ParsedVariants = { ok: [], bad: [] };
  for (const b of blocks) {
    let j: unknown;
    try {
      j = JSON.parse(b.trim());
    } catch {
      continue;
    }
    const items = Array.isArray(j) ? j : (j as { items?: unknown[] })?.items;
    if (!Array.isArray(items)) continue;
    for (const it of items) {
      const mid = String((it as { mistakeId?: unknown })?.mistakeId ?? '').trim();
      try {
        const v = vVariant(it);
        if (!known.has(mid)) {
          out.bad.push(`ID 对不上（${mid || '没写 ID'}）：${v.stem.slice(0, 30)}`);
          continue;
        }
        out.ok.push({ mistakeId: mid, stem: v.stem, options: v.options.length ? v.options : undefined, answer: v.answer, solution: v.solution, changed: v.changed, source, checked: false });
      } catch (e) {
        out.bad.push(`${e instanceof Error ? e.message : '格式不对'}：${JSON.stringify(it).slice(0, 40)}`);
      }
    }
  }
  return out;
}
/** 仓库 parent/claude/ 里还没导入过的文件 */
export async function importFromRepo(f: typeof fetch = fetch): Promise<{ files: number; added: number; bad: string[] }> {
  const st = await getParentState();
  const done = { ...(st.imported || {}) };
  const list = await listRepoDir(CLAUDE_DIR, f);
  const known = new Set((await db.mistakes.toArray()).map((m) => m.id));
  let files = 0;
  let added = 0;
  const bad: string[] = [];
  for (const [name, sha] of list) {
    if (!name.endsWith('.json') || done[name] === sha) continue;
    const j = await getRepoJSON<unknown>(`${CLAUDE_DIR}/${name}`, f).catch(() => null);
    const r = parseVariants('```json\n' + JSON.stringify(j) + '\n```', known);
    await addDrafts(r.ok.map((x) => ({ ...x, ask: `仓库 ${name}` })));
    bad.push(...r.bad.map((b) => `${name}：${b}`));
    added += r.ok.length;
    files++;
    done[name] = sha;
  }
  await setParentState({ imported: done });
  return { files, added, bad };
}
