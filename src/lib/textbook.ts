/**
 * 课本知识库：课本包（zip，由 scripts/build_textbook_pack.py 生成）只导入到这台 iPad 的 IndexedDB，
 * 不进仓库、不进部署包（SPEC：课本只在本机存储，避免原文出现在公开网址上）。
 *  - 生物：诊断前在本地检索最相关的课本段落发给模型（代替联网搜索），出处写到书页，并能核对原文。
 *  - 英语：查词时找课本原句（按词建的倒排索引）。
 */
import { strFromU8, unzipSync } from 'fflate';
import { db } from './db';
import type { WebSource } from './types';

export type TbSubject = '生物' | '英语';
export interface TbBook {
  id: string;
  subject: TbSubject;
  version: string;
  book: string;
  /** 「必修1」「选择性必修1」「选必1」 */
  short: string;
  pages: number;
  chars: number;
  ocr?: boolean;
  importedAt: number;
}
export interface TbPage {
  layout?: {version:number; importedAt:number; joins:number[]};
  bookId: string;
  pdf: number;
  printed: number | null;
  text: string;
}
export interface TbTerm {
  term: string;
  refs: string[];
}

export const VERSION_ORDER = ['人教版', '外研版', '北师大版', '译林版', '沪教版', '沪外教版', '冀教版', '重大版'];
const PACK_FORMAT = 'gaokao-textbook-pack';
const MAX_REFS = 300;

export function bookLabel(b: Pick<TbBook, 'subject' | 'version' | 'short'>): string {
  return b.subject === '生物' && b.version === '人教版' ? b.short : `${b.version.replace(/版$/, '')} ${b.short}`;
}
export function pageLabel(p: Pick<TbPage, 'pdf' | 'printed'>): string {
  return p.printed ? `第 ${p.printed} 页` : `PDF 第 ${p.pdf} 页`;
}

// ---------------- 导入 / 删除 ----------------
export async function importPack(file: Blob, onProgress?: (msg: string) => void): Promise<{ books: number; pages: number }> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  if (!files['manifest.json']) throw new Error('不是课本包（缺少 manifest.json）');
  const m = JSON.parse(strFromU8(files['manifest.json'])) as { format: string; books: Omit<TbBook, 'importedAt'>[] };
  if (m.format !== PACK_FORMAT) throw new Error('不是课本包');
  let pages = 0;
  let english = false;
  for (const [i, b] of m.books.entries()) {
    onProgress?.(`导入 ${i + 1}/${m.books.length}：${bookLabel(b)}`);
    const raw = files[`books/${b.id}.json`];
    if (!raw) throw new Error(`课本包里缺少 ${b.id}`);
    const d = JSON.parse(strFromU8(raw)) as { pages: Omit<TbPage, 'bookId'>[] };
    const rows: TbPage[] = d.pages.map((p) => ({ ...p, bookId: b.id, layout: undefined }));
    await db.transaction('rw', db.tbBooks, db.tbPages, async () => {
      await db.tbPages.where('bookId').equals(b.id).delete();
      await db.tbPages.bulkPut(rows);
      await db.tbBooks.put({ ...b, importedAt: Date.now() });
    });
    pages += rows.length;
    if (b.subject === '英语') english = true;
  }
  if (english) await rebuildTerms(onProgress);
  invalidate();
  return { books: m.books.length, pages };
}

export async function deleteBooks(ids: string[]): Promise<void> {
  const books = await db.tbBooks.bulkGet(ids);
  await db.transaction('rw', db.tbBooks, db.tbPages, async () => {
    for (const id of ids) await db.tbPages.where('bookId').equals(id).delete();
    await db.tbBooks.bulkDelete(ids);
  });
  if (books.some((b) => b?.subject === '英语')) await rebuildTerms();
  invalidate();
}

/** 英语课本的倒排索引：词 → 出现的页（每个词最多记 300 页，人教版优先） */
export async function rebuildTerms(onProgress?: (msg: string) => void): Promise<number> {
  onProgress?.('建立英语课本索引…');
  const books = (await db.tbBooks.where('subject').equals('英语').toArray()).sort(byVersion);
  const map = new Map<string, string[]>();
  for (const b of books) {
    const pages = await db.tbPages.where('bookId').equals(b.id).toArray();
    for (const p of pages) {
      const ref = `${p.bookId}|${p.pdf}`;
      for (const t of new Set(p.text.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) || [])) {
        const arr = map.get(t);
        if (!arr) map.set(t, [ref]);
        else if (arr.length < MAX_REFS) arr.push(ref);
      }
    }
  }
  await db.transaction('rw', db.tbTerms, async () => {
    await db.tbTerms.clear();
    await db.tbTerms.bulkPut([...map.entries()].map(([term, refs]) => ({ term, refs })));
  });
  return map.size;
}

function byVersion(a: TbBook, b: TbBook) {
  return VERSION_ORDER.indexOf(a.version) - VERSION_ORDER.indexOf(b.version) || a.id.localeCompare(b.id);
}

// ---------------- 中文检索（生物） ----------------
export interface Chunk {
  bookId: string;
  pdf: number;
  printed: number | null;
  text: string;
}
interface Corpus {
  books: Map<string, TbBook>;
  chunks: Chunk[];
  sets: Set<string>[];
  df: Map<string, number>;
  avgLen: number;
}
const corpora = new Map<string, Promise<Corpus>>();
function invalidate() {
  corpora.clear();
}

const CJK_RUN = /[\u4e00-\u9fff]+/g;
// 题目里的套话，不能当检索词
const STOP = new Set(['下列', '列叙', '叙述', '述正', '述错', '述不', '正确', '确的', '错误', '误的', '的是', '说法', '法正', '法错', '有关', '关于', '选项', '不正', '以下', '哪项', '哪些', '哪个', '是什', '什么', '为什', '么原', '下图', '如图', '图中', '据图', '分析', '回答', '问题', '的叙', '不合', '合理', '理的', '一项', '项是', '能够', '可以']);

/** 检索词：汉字两两相邻的二元组 + 英文 / 数字词（DNA、ATP、CO2） */
export function queryTerms(q: string): string[] {
  const out = new Set<string>();
  for (const run of q.match(CJK_RUN) || []) for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
  for (const w of q.match(/[A-Za-z][A-Za-z0-9+\-]{1,}/g) || []) out.add(w.toLowerCase());
  return [...out].filter((t) => !STOP.has(t));
}
function termSet(text: string): Set<string> {
  const s = new Set<string>();
  for (const run of text.match(CJK_RUN) || []) for (let i = 0; i + 1 < run.length; i++) s.add(run.slice(i, i + 2));
  for (const w of text.match(/[A-Za-z][A-Za-z0-9+\-]{1,}/g) || []) s.add(w.toLowerCase());
  return s;
}

/** 一页切成 ≤360 字的段（按段落累加，太长的段按句号切） */
export function chunkPage(p: TbPage, max = 360): Chunk[] {
  const out: Chunk[] = [];
  let buf = '';
  const push = () => {
    if (buf.trim()) out.push({ bookId: p.bookId, pdf: p.pdf, printed: p.printed, text: buf.trim() });
    buf = '';
  };
  for (const para of p.text.split('\n')) {
    const parts = para.length > max ? para.match(/[^。！？]+[。！？]?/g) || [para] : [para];
    for (const s of parts) {
      if (buf.length + s.length > max) push();
      buf += (buf && !buf.endsWith('\n') && parts.length === 1 ? '\n' : '') + s;
    }
  }
  push();
  return out;
}

async function corpus(subject: TbSubject): Promise<Corpus> {
  let c = corpora.get(subject);
  if (!c) {
    c = (async () => {
      const books = await db.tbBooks.where('subject').equals(subject).toArray();
      const chunks: Chunk[] = [];
      for (const b of books) for (const p of await db.tbPages.where('bookId').equals(b.id).sortBy('pdf')) chunks.push(...chunkPage(p));
      const sets = chunks.map((x) => termSet(x.text));
      const df = new Map<string, number>();
      for (const s of sets) for (const t of s) df.set(t, (df.get(t) || 0) + 1);
      const avgLen = chunks.reduce((a, x) => a + x.text.length, 0) / Math.max(1, chunks.length);
      return { books: new Map(books.map((b) => [b.id, b])), chunks, sets, df, avgLen };
    })();
    corpora.set(subject, c);
  }
  return c;
}

function count(hay: string, needle: string): number {
  let n = 0;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) n++;
  return n;
}

export interface Hit {
  chunk: Chunk;
  book: TbBook;
  score: number;
  terms: string[];
}

/** BM25 风格打分；只用汉字二元组和英文词，不需要分词 */
export async function searchTextbook(subject: TbSubject, q: string, opts: { k?: number; version?: string; minScore?: number } = {}): Promise<Hit[]> {
  const c = await corpus(subject);
  const N = c.chunks.length;
  if (!N) return [];
  const qt = queryTerms(q).filter((t) => c.df.has(t));
  const idf = new Map(qt.map((t) => [t, Math.log(1 + (N - c.df.get(t)! + 0.5) / (c.df.get(t)! + 0.5))]));
  const hits: Hit[] = [];
  c.chunks.forEach((ch, i) => {
    const book = c.books.get(ch.bookId)!;
    if (opts.version && book.version !== opts.version) return;
    let score = 0;
    const matched: string[] = [];
    const lower = /[a-z]/.test(qt.join('')) ? ch.text.toLowerCase() : ch.text;
    for (const t of qt) {
      if (!c.sets[i].has(t)) continue;
      const tf = count(lower, t);
      score += (idf.get(t)! * (tf * 2.2)) / (tf + 1.2 * (0.25 + (0.75 * ch.text.length) / c.avgLen));
      matched.push(t);
    }
    if (score > (opts.minScore ?? 0)) hits.push({ chunk: ch, book, score, terms: matched });
  });
  hits.sort((a, b) => b.score - a.score);
  // 同一页只留一段，结果更分散
  const seen = new Set<string>();
  const out: Hit[] = [];
  for (const h of hits) {
    const key = `${h.chunk.bookId}|${h.chunk.pdf}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(h);
    if (out.length >= (opts.k ?? 8)) break;
  }
  return out;
}

/** 把命中的检索词在文字里标出来：返回 [文字, 是否命中] 段 */
export function markTerms(text: string, terms: string[]): [string, boolean][] {
  const mask = new Uint8Array(text.length);
  const lower = text.toLowerCase();
  for (const t of terms) for (let i = lower.indexOf(t); i >= 0; i = lower.indexOf(t, i + 1)) mask.fill(1, i, i + t.length);
  const out: [string, boolean][] = [];
  let s = 0;
  for (let i = 1; i <= text.length; i++) {
    if (i === text.length || mask[i] !== mask[s]) {
      out.push([text.slice(s, i), mask[s] === 1]);
      s = i;
    }
  }
  return out;
}

export async function hasTextbook(subject: TbSubject): Promise<boolean> {
  return (await db.tbBooks.where('subject').equals(subject).count()) > 0;
}

// ---------------- 生物：诊断用的课本摘录、出处核对 ----------------
export interface Excerpts {
  text: string;
  sources: WebSource[];
}

/** 取和这道题最相关的课本段落（最多 k 段，约 1500 字），没有课本包或没找到时返回 null */
export async function bioExcerpts(query: string, k = 5): Promise<Excerpts | null> {
  if (!(await hasTextbook('生物'))) return null;
  const hits = (await searchTextbook('生物', query, { k, version: '人教版' })).filter((h) => h.score >= 2);
  if (!hits.length) return null;
  const lines = hits.map((h, i) => `[${i + 1}]【${h.book.short} ${h.chunk.printed ? `第${h.chunk.printed}页` : `PDF第${h.chunk.pdf}页`}】${h.chunk.text.replace(/\n+/g, ' ')}`);
  return {
    text: lines.join('\n'),
    sources: hits.map((h) => ({ url: textbookURL(h.chunk.bookId, h.chunk.pdf), title: `${bookLabel(h.book)} ${pageLabel(h.chunk)}` })),
  };
}

/** 课本来源用伪 URL 存进 sources，界面上点开看原文 */
export const textbookURL = (bookId: string, pdf: number) => `textbook:${bookId}#${pdf}`;
export function parseTextbookURL(url: string): { bookId: string; pdf: number } | null {
  const m = /^textbook:([\w-]+)#(\d+)$/.exec(url);
  return m ? { bookId: m[1], pdf: Number(m[2]) } : null;
}

/** 按「册 + 书页」找人教版生物课本的页 */
export async function findBioPage(short: string, printed: number): Promise<{ book: TbBook; page: TbPage } | null> {
  const book = (await db.tbBooks.where('subject').equals('生物').toArray()).find((b) => b.version === '人教版' && b.short === short);
  if (!book) return null;
  const page = (await db.tbPages.where('bookId').equals(book.id).toArray()).find((p) => p.printed === printed);
  return page ? { book, page } : null;
}

/** 这句话的汉字二元组有多少出现在课本这一页（含前后页）里：0–1 */
export function claimOverlap(claim: string, pageText: string): number {
  const t = queryTerms(claim.replace(/【[^】]*】/g, '')).filter((x) => /[\u4e00-\u9fff]/.test(x));
  if (!t.length) return 0;
  return t.filter((x) => pageText.includes(x)).length / t.length;
}

export async function pageAround(bookId: string, pdf: number): Promise<{ prev?: TbPage; page?: TbPage; next?: TbPage }> {
  const [prev, page, next] = await db.tbPages.bulkGet([
    [bookId, pdf - 1],
    [bookId, pdf],
    [bookId, pdf + 1],
  ]);
  return { prev, page, next };
}

// ---------------- 英语：课本原句 ----------------
export interface Example {
  sentence: string;
  book: TbBook;
  page: TbPage;
}

const PLACE = new Set(['sb', 'sth', "one's", 'oneself', 'somebody', 'something', 'someone']);
function phraseRegex(phrase: string): RegExp {
  const ws = phrase.toLowerCase().replace(/[()…]/g, ' ').split(/\s+/).filter(Boolean);
  const parts = ws.map((w, i) => {
    if (PLACE.has(w.replace(/\.$/, ''))) return "[a-z']+";
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return i === 0 ? `${esc.replace(/e$/, '')}[a-z]*` : esc;
  });
  return new RegExp(`\\b${parts.join("\\s+(?:[a-z']+\\s+)?")}\\b`, 'i');
}

function sentenceAt(text: string, idx: number): string {
  // 课本包里一段是一行；不跨行（标题、图注单独成行）
  const ls = text.lastIndexOf('\n', idx - 1) + 1;
  const le = text.indexOf('\n', idx);
  const line = text.slice(ls, le < 0 ? text.length : le);
  const i = idx - ls;
  let s = i;
  while (s > 0 && !/[.!?]["”’]?\s/.test(line.slice(Math.max(0, s - 3), s))) s--;
  let e = i;
  while (e < line.length && !/[.!?]/.test(line[e])) e++;
  while (e + 1 < line.length && /["”’]/.test(line[e + 1])) e++;
  return line.slice(s, Math.min(line.length, e + 1)).trim();
}

/** 课本里含这个词（任一词形）或短语的句子，人教版优先，每本书最多一句 */
export async function textbookExamples(forms: string[], limit = 3): Promise<Example[]> {
  const words = [...new Set(forms.map((f) => f.toLowerCase().trim()).filter(Boolean))];
  if (!words.length || !(await hasTextbook('英语'))) return [];
  const phrase = words.find((w) => w.includes(' '));
  const keys = phrase
    ? [phrase.split(/\s+/).filter((w) => !PLACE.has(w)).sort((a, b) => b.length - a.length)[0]]
    : words;
  const rows = await db.tbTerms.bulkGet(keys);
  const refs = [...new Set(rows.flatMap((r) => r?.refs || []))];
  const books = new Map((await db.tbBooks.where('subject').equals('英语').toArray()).map((b) => [b.id, b]));
  refs.sort((a, b) => byVersion(books.get(a.split('|')[0])!, books.get(b.split('|')[0])!) || Number(a.split('|')[1]) - Number(b.split('|')[1]));
  const re = phrase ? phraseRegex(phrase) : new RegExp(`\\b(?:${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');
  const out: Example[] = [];
  const usedBooks = new Set<string>();
  for (const ref of refs) {
    const [bookId, pdf] = ref.split('|');
    if (usedBooks.has(bookId)) continue;
    const page = await db.tbPages.get([bookId, Number(pdf)]);
    if (!page) continue;
    const m = re.exec(page.text);
    if (!m) continue;
    const sentence = sentenceAt(page.text, m.index);
    // 太短（标题）、太长（没切开）或中文多的不要
    if (sentence.length < 25 || sentence.length > 260 || /[\u4e00-\u9fff]/.test(sentence)) continue;
    out.push({ sentence, book: books.get(bookId)!, page });
    usedBooks.add(bookId);
    if (out.length >= limit) break;
  }
  return out;
}

// ---------------- 从私有 GitHub 仓库更新课本包 ----------------
// 课本包放在一个**私有**仓库里（不是公开的应用仓库）。只读 token 只存在这台 iPad（kv 'tbSource'），备份不导出。
export const TB_SOURCE_KEY = 'tbSource';
export const DEFAULT_TB_REPO = 'zhouyibin8/gaokao-textbooks';
export interface TbSource {
  repo: string;
  token: string;
  /** 已导入的课本包：文件名 → git sha（判断有没有更新） */
  shas: Record<string, string>;
}
export interface RemotePack {
  name: string;
  sha: string;
  size: number;
  /** 本机导入的不是这个版本 */
  outdated: boolean;
}

export async function getTbSource(): Promise<TbSource> {
  const v = (await db.kv.get(TB_SOURCE_KEY))?.value as Partial<TbSource> | undefined;
  return { repo: v?.repo || DEFAULT_TB_REPO, token: v?.token || '', shas: v?.shas || {} };
}
export async function setTbSource(patch: Partial<TbSource>): Promise<TbSource> {
  const next = { ...(await getTbSource()), ...patch };
  await db.kv.put({ key: TB_SOURCE_KEY, value: next });
  return next;
}

async function gh(src: TbSource, path: string, raw = false, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!src.token) throw new Error('还没有填 GitHub token');
  if (!/^[\w.-]+\/[\w.-]+$/.test(src.repo)) throw new Error('仓库要写成「用户名/仓库名」');
  let r: Response;
  try {
    r = await fetchImpl(`https://api.github.com/repos/${src.repo}/contents${path ? '/' + path : ''}`, {
      headers: { Authorization: `Bearer ${src.token}`, Accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      cache: 'no-store',
    });
  } catch {
    throw new Error('连不上 GitHub，检查一下网络');
  }
  if (r.status === 401) throw new Error('token 不对或已过期，请重新生成一个');
  if (r.status === 403) throw new Error('GitHub 拒绝了（token 权限不够，或请求太频繁，过一会儿再试）');
  if (r.status === 404) throw new Error(`找不到仓库 ${src.repo}（名字不对，或 token 没有这个仓库的读取权限）`);
  if (!r.ok) throw new Error(`GitHub 返回 ${r.status}`);
  return r;
}

/** 仓库根目录里的 .zip 课本包 */
export async function listRemotePacks(src: TbSource, fetchImpl?: typeof fetch): Promise<RemotePack[]> {
  const items = (await (await gh(src, '', false, fetchImpl)).json()) as { name: string; sha: string; size: number; type: string }[];
  return items
    .filter((x) => x.type === 'file' && /\.zip$/i.test(x.name))
    .map((x) => ({ name: x.name, sha: x.sha, size: x.size, outdated: src.shas[x.name] !== x.sha }));
}

/** 下载并导入有更新的课本包（force：全部重新导入） */
export async function syncFromGitHub(onProgress?: (msg: string) => void, opts: { force?: boolean; fetchImpl?: typeof fetch } = {}): Promise<{ imported: string[]; upToDate: string[] }> {
  let src = await getTbSource();
  onProgress?.('检查 GitHub 上的课本包…');
  const packs = await listRemotePacks(src, opts.fetchImpl);
  if (!packs.length) throw new Error('仓库里没有 .zip 课本包');
  const imported: string[] = [];
  const upToDate: string[] = [];
  for (const p of packs) {
    if (!p.outdated && !opts.force) {
      upToDate.push(p.name);
      continue;
    }
    onProgress?.(`下载 ${p.name}（${(p.size / 1048576).toFixed(1)} MB）…`);
    const blob = await (await gh(src, encodeURIComponent(p.name), true, opts.fetchImpl)).blob();
    await importPack(blob, onProgress);
    src = await setTbSource({ shas: { ...src.shas, [p.name]: p.sha } });
    imported.push(p.name);
  }
  return { imported, upToDate };
}
