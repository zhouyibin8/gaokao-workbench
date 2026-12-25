/**
 * 日报 / 周报：数字在前端从本机数据算（stats.buildReport），AI 只写周报的「下周建议」（SPEC 9.2，不编数字）。
 * 存在 reports 表里给学生看；打开了「发邮件」的话，同一份 Markdown 上传到私有仓库 reports/，
 * 仓库里的 GitHub Actions 每晚把当天日报（周日加周报）发到 Berry 的邮箱。报告里没有题目原文。
 */
import { isParentDevice } from './device';
import { displayPath } from './curriculum/knowledge';
import { callText } from './ai';
import { db } from './db';
import { buildReport, reportMarkdown, weekStartOf, ymd, type PeriodReport } from './stats';
import { DAY, dayStart } from './srs';
import { getTbSource } from './textbook';
import type { ReportRow } from './types';
import * as PW from '../prompts/weekly';

export const REPORT_SYNC_KEY = 'reportSync';
export interface ReportSync {
  /** 上传到私有仓库，由仓库的定时任务发邮件 */
  enabled: boolean;
  /** 上次上传成功 / 失败 */
  lastAt?: number;
  lastError?: string;
}
export async function getReportSync(): Promise<ReportSync> {
  return ((await db.kv.get(REPORT_SYNC_KEY))?.value as ReportSync) || { enabled: false };
}
export async function setReportSync(p: Partial<ReportSync>) {
  const next = { ...(await getReportSync()), ...p };
  await db.kv.put({ key: REPORT_SYNC_KEY, value: next });
  return next;
}

function nodeLabel(subject: string, id: string): string {
  const p = displayPath(subject as Parameters<typeof displayPath>[0], id);
  // 专题 + 最细的那一级（如「数列 › 题型二：数列求和」）
  return (p.length > 2 ? [p[0], p[p.length - 1]] : p).join(' › ') || id;
}

export async function computeReport(kind: '日报' | '周报', at: number): Promise<PeriodReport> {
  const [mistakes, vocab, essays, exams, prompts] = await Promise.all([db.mistakes.toArray(), db.vocab.toArray(), db.essays.toArray(), db.exams.toArray(), db.essayPrompts.toArray()]);
  const { examTotal } = await import('./exams');
  return buildReport(kind, at, {
    mistakes,
    vocab,
    essays,
    exams: exams.map((e) => ({ name: e.name, date: e.date, total: examTotal(e)?.total, classRank: e.classRank, gradeRank: e.gradeRank })),
    essayTitles: new Map(prompts.map((p) => [p.id, p.title])),
    nodeLabel,
  });
}

export const reportKey = (kind: '日报' | '周报', at: number) => `${kind}:${ymd(kind === '日报' ? dayStart(at) : weekStartOf(at))}`;

/** 重新计算今天的日报和本周周报（保留已有的 AI 建议），返回有变化的行 */
export async function refreshReports(now = Date.now()): Promise<ReportRow[]> {
  const changed: ReportRow[] = [];
  const jobs: ['日报' | '周报', number][] = [
    ['日报', now],
    ['周报', now],
  ];
  // 昨天的日报、上周的周报如果还没有，也补上（那天没打开应用的话就是"没有学习"）
  if (!(await db.reports.get(reportKey('日报', now - DAY)))) jobs.push(['日报', now - DAY]);
  if (!(await db.reports.get(reportKey('周报', now - 7 * DAY)))) jobs.push(['周报', now - 7 * DAY]);
  for (const [kind, at] of jobs) {
    const key = reportKey(kind, at);
    const old = await db.reports.get(key);
    const r = await computeReport(kind, at);
    const markdown = reportMarkdown(r, old?.advice);
    if (old && old.markdown === markdown) continue;
    const row: ReportRow = { key, kind, markdown, advice: old?.advice, createdAt: old?.createdAt || Date.now(), uploadedAt: undefined, seenAt: old?.seenAt };
    await db.reports.put(row);
    changed.push(row);
  }
  return changed;
}

/** 周报的下周建议：只给前端算好的数字，不给题目原文 */
export async function weeklyAdvice(key: string, signal?: AbortSignal): Promise<string> {
  const row = await db.reports.get(key);
  if (!row) throw new Error('没有这份周报');
  const { value } = await callText({ role: 'writing', purpose: '周报·建议', system: PW.SYSTEM, user: row.markdown, timeoutMs: 120000, signal });
  const at = new Date(key.split(':')[1] + 'T12:00:00').getTime();
  const r = await computeReport('周报', at);
  await db.reports.put({ ...row, advice: value, markdown: reportMarkdown(r, value), uploadedAt: undefined });
  return value;
}

// ---------------- 上传到私有仓库（发邮件用） ----------------
function b64utf8(s: string): string {
  return b64bytes(new TextEncoder().encode(s));
}
export function b64bytes(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function reportPath(key: string): string {
  const [kind, date] = key.split(':');
  return `reports/${kind === '日报' ? 'daily' : 'weekly'}/${date}.md`;
}

/** 新建或覆盖仓库里的一个文件（需要 token 有 Contents 读写权限） */
export async function putRepoFile(path: string, content: string | Uint8Array, message: string, fetchImpl: typeof fetch = fetch, expectedRepo?:string, checkExisting?: (sha: string | undefined) => Promise<boolean | void>): Promise<string | undefined> {
  const src = await getTbSource();
  if(expectedRepo && src.repo!==expectedRepo)throw Error("仓库配置已更改，请重新确认");
  if (!src.token) throw new Error('还没有填 GitHub token（在「课本」页填）');
  const url = `https://api.github.com/repos/${src.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  const headers = { Authorization: `Bearer ${src.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  let sha: string | undefined;
  const g = await fetchImpl(url, { headers, cache: 'no-store' });
  if (g.ok) sha = ((await g.json()) as { sha?: string }).sha;
  else if (g.status === 401) throw new Error('token 不对或已过期');
  if (checkExisting) {
    if ((g.ok && !sha) || (!g.ok && g.status !== 404)) throw new Error('无法核实私库当前版本，未上传');
    if (await checkExisting(sha) === false) return sha;
  }
  const r = await fetchImpl(url, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ message, content: typeof content === 'string' ? b64utf8(content) : b64bytes(content), sha }) });
  if (r.status === 403 || r.status === 404) throw new Error('token 没有写入权限：要把 token 的 Contents 权限改成 Read and write');
  if (r.status === 409 || r.status === 422) throw new Error('仓库里的文件刚被改过，稍后会自动重试');
  if (!r.ok) throw new Error(`上传失败（${r.status}）`);
  if (checkExisting) return (await r.json().catch(() => undefined))?.content?.sha;
}

/** 把还没上传的报告传上去。没开同步就什么都不做 */
export async function uploadPending(fetchImpl: typeof fetch = fetch): Promise<number> {
  const sync = await getReportSync();
  if (!sync.enabled || !navigator.onLine || isParentDevice()) return 0;
  const rows = (await db.reports.toArray()).filter((r) => !r.uploadedAt);
  let n = 0;
  try {
    for (const r of rows) {
      await putRepoFile(reportPath(r.key), r.markdown, `${r.key}`, fetchImpl);
      await db.reports.update(r.key, { uploadedAt: Date.now() });
      n++;
    }
    await setReportSync({ lastAt: Date.now(), lastError: undefined });
  } catch (e) {
    await setReportSync({ lastError: e instanceof Error ? e.message : String(e) });
  }
  return n;
}

let busy = false;
/** 打开应用、切到后台、做完复习时调用：算报告 → 周日晚上自动补 AI 建议 → 上传 */
export async function syncReports(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    await refreshReports();
    const now = new Date();
    const wk = reportKey('周报', Date.now());
    const row = await db.reports.get(wk);
    const s = (await db.kv.get('settings'))?.value as { apiKey?: string } | undefined;
    if (row && !row.advice && now.getDay() === 0 && now.getHours() >= 19 && s?.apiKey && navigator.onLine) await weeklyAdvice(wk).catch(() => {});
    await uploadPending();
  } finally {
    busy = false;
  }
}
