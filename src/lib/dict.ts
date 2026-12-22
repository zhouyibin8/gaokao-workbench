/**
 * 英语查词与单词本（SPEC 6）。
 *  - 查词卡片按词缓存：同一个词第二次查立即出；换了句子只补问「用的是第几个义项」。
 *  - 课标级别只查本地表（data/vocab/curriculum-levels.json），不让 AI 判断。
 *  - 单词本按词做间隔复习：看词说义（自评）/ 看义拼写 / 原句挖空（自动判对错）。
 */
import { db } from './db';
import { callJSON } from './ai';
import { vDict, vSense, vTopics } from './schema';
import { dayStart } from './srs';
import type { DictCard, DictCacheRow, VocabContext, VocabEntry, VocabLevel, VocabMode } from './types';
import * as PD from '../prompts/dict';
import * as PT from '../prompts/vocab-topic';

// ---------------- 课标级别（本地表，懒加载） ----------------
let levelMap: Map<string, VocabLevel> | null = null;
export async function levels(): Promise<Map<string, VocabLevel>> {
  if (levelMap) return levelMap;
  const data = (await import('../../data/vocab/curriculum-levels.json')).default as Record<string, string>;
  const m = new Map<string, VocabLevel>();
  const add = (s: string, lv: VocabLevel) => s.split(' ').forEach((w) => w && !m.has(w) && m.set(w, lv));
  add(data.junior, '初中');
  add(data.required, '必修');
  add(data.elective, '选必');
  levelMap = m;
  return m;
}

/** 先看原形，再看原词；短语看里面最难的实词 */
export async function levelOf(word: string, lemma: string): Promise<VocabLevel> {
  const m = await levels();
  const one = (w: string) => m.get(w.toLowerCase());
  const direct = one(lemma) || one(word);
  if (direct) return direct;
  if (/\s/.test(lemma)) {
    const order: VocabLevel[] = ['初中', '必修', '选必', '课标外'];
    const parts = lemma.toLowerCase().split(/\s+/).filter((w) => w.length > 2 && !['one', 'sth', 'sb', "one's", 'the'].includes(w));
    const lv = parts.map((w) => one(w) || '课标外');
    return lv.reduce<VocabLevel>((a, b) => (order.indexOf(b) > order.indexOf(a) ? b : a), '初中');
  }
  return '课标外';
}

// ---------------- 查词 ----------------
export const normWord = (w: string) =>
  w
    .trim()
    .replace(/[’‘]/g, "'")
    .replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '')
    .replace(/\s+/g, ' ');

/** 句子的短键（缓存义项用） */
function ctxKey(sentence: string): string {
  let h = 0;
  for (const ch of sentence) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `${sentence.length}:${h}`;
}

export interface LookupResult {
  card: DictCard;
  /** 当前句子用的义项；undefined = 还在判断 */
  sense?: number;
  level: VocabLevel;
  cached: boolean;
}

/**
 * 查词。cached 时立即返回；义项需要补问时通过 onSense 回调更新。
 */
export async function lookup(raw: string, sentence: string, onSense?: (n: number) => void): Promise<LookupResult> {
  const word = normWord(raw);
  if (!word) throw new Error('没有可查的英文单词');
  const key = word.toLowerCase();
  const row = await db.dict.get(key);
  if (row) {
    const level = await levelOf(word, row.card.lemma);
    if (!sentence) return { card: row.card, sense: 0, level, cached: true };
    const k = ctxKey(sentence);
    if (row.senseByContext[k] !== undefined) return { card: row.card, sense: row.senseByContext[k], level, cached: true };
    if (row.card.senses.length <= 1) return { card: row.card, sense: 0, level, cached: true };
    // 后台补问义项
    (async () => {
      try {
        const { value } = await callJSON(
          { role: 'fast', purpose: '查词·义项', system: PD.SENSE_SYSTEM, user: PD.senseUser(word, row.card.senses, sentence) },
          (j) => vSense(j, row.card.senses.length),
        );
        await db.dict.update(key, (r) => {
          r.senseByContext[k] = value;
        });
        onSense?.(value);
      } catch {
        onSense?.(0);
      }
    })();
    return { card: row.card, level, cached: true };
  }
  const { value } = await callJSON({ role: 'fast', purpose: '查词', system: PD.SYSTEM, user: PD.user(word, sentence) }, vDict);
  const card: DictCard = {
    word,
    lemma: value.lemma,
    isPhrase: value.isPhrase,
    phonetic: value.phonetic,
    senses: value.senses,
    forms: value.forms,
    derivatives: value.derivatives,
    collocations: value.collocations,
    confusables: value.confusables,
  };
  const cacheRow: DictCacheRow = { key, card, senseByContext: sentence ? { [ctxKey(sentence)]: value.sense } : {}, at: Date.now() };
  await db.dict.put(cacheRow);
  // 原形也缓存一份（went 查过之后查 go 也是即时的）
  const lk = card.lemma.toLowerCase();
  if (lk !== key && !(await db.dict.get(lk))) await db.dict.put({ key: lk, card: { ...card, word: card.lemma }, senseByContext: {}, at: Date.now() });
  return { card, sense: value.sense, level: await levelOf(word, card.lemma), cached: false };
}

/** 发音：系统自带的语音（离线可用） */
export function speak(text: string, accent: 'uk' | 'us') {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = accent === 'uk' ? 'en-GB' : 'en-US';
    u.rate = 0.9;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch {
    /* 不支持就算了 */
  }
}

// ---------------- 单词本 ----------------
export async function addToVocab(card: DictCard, level: VocabLevel, ctx?: Omit<VocabContext, 'addedAt'>): Promise<VocabEntry> {
  const lemma = card.lemma.toLowerCase();
  const now = Date.now();
  return db.transaction('rw', db.vocab, async () => {
    const cur = await db.vocab.get(lemma);
    const context = ctx?.sentence ? [{ ...ctx, addedAt: now }] : [];
    if (cur) {
      const has = cur.contexts.some((c) => c.sentence === ctx?.sentence);
      const next = { ...cur, card: { ...card, word: card.lemma }, contexts: has ? cur.contexts : [...cur.contexts, ...context] };
      await db.vocab.put(next);
      return next;
    }
    const e: VocabEntry = { lemma, card: { ...card, word: card.lemma }, level, contexts: context, addedAt: now, srs: { step: 0, nextReviewAt: dayStart(now, 1) }, reviews: [] };
    await db.vocab.put(e);
    return e;
  });
}

/** 单词的复习间隔（天）：比错题短一点，前几次更密 */
export const VOCAB_INTERVALS = [1, 2, 4, 7, 15, 30, 60];

export function applyVocabReview(e: VocabEntry, mode: VocabMode, correct: boolean, at: number, rating?: VocabEntry['reviews'][number]['rating']): VocabEntry {
  // 自评「半会」：不升级也不清零，明天再来
  const half = rating === '半会';
  const step = correct && !half ? Math.min(e.srs.step + 1, VOCAB_INTERVALS.length) : half ? e.srs.step : 0;
  const days = correct && !half ? VOCAB_INTERVALS[Math.min(step, VOCAB_INTERVALS.length) - 1] : 1;
  return { ...e, srs: { step, nextReviewAt: dayStart(at, days) }, reviews: [...e.reviews, { at, mode, correct, rating }] };
}

/** 选复习方式：新词先看词说义，熟一点看义拼写，有原句的穿插挖空 */
export function modeFor(e: VocabEntry): VocabMode {
  if (e.card.isPhrase) return e.srs.step >= 2 && e.contexts.length ? '原句挖空' : '看词说义';
  if (e.srs.step <= 1) return '看词说义';
  if (e.contexts.length && e.srs.step % 2 === 1) return '原句挖空';
  return '看义拼写';
}

export function dueVocab(all: VocabEntry[], now: number, cap: number): { queue: VocabEntry[]; overflow: number } {
  const due = all.filter((e) => e.srs.nextReviewAt <= now).sort((a, b) => a.srs.nextReviewAt - b.srs.nextReviewAt || a.addedAt - b.addedAt);
  return { queue: due.slice(0, cap), overflow: Math.max(0, due.length - cap) };
}

/** 看义拼写：忽略大小写、首尾空格、弯引号 */
export function spellingOk(input: string, answer: string): boolean {
  const n = (s: string) => s.trim().toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
  return n(input) === n(answer);
}

/** 原句挖空：把句子里的那个词形换成下划线 */
export function cloze(sentence: string, form: string): { text: string; answer: string } | null {
  const esc = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^A-Za-z])(${esc})(?=[^A-Za-z]|$)`, 'i');
  const m = re.exec(sentence);
  if (!m) return null;
  const start = m.index + m[1].length;
  const answer = sentence.slice(start, start + m[2].length);
  const hint = answer[0];
  return { text: `${sentence.slice(0, start)}${hint}${'_'.repeat(Math.max(3, answer.length - 1))}${sentence.slice(start + answer.length)}`, answer };
}

/** 多语境轮换：收词满 7 天后，原句挖空改从本机课本里找一句新句子（每次复习轮换），避免只记住一个句子 */
export const NEW_CONTEXT_AFTER_DAYS = 7;
export function wantsNewContext(e: Pick<VocabEntry, 'addedAt'>, now = Date.now()): boolean {
  return now - e.addedAt >= NEW_CONTEXT_AFTER_DAYS * 86400000;
}
/** 在候选句子里挑一句：排除收词时的原句，按复习次数轮换；返回挖好的空 */
export function pickNewContext(
  e: Pick<VocabEntry, 'contexts' | 'card' | 'reviews'>,
  sentences: string[],
): { sentence: string; text: string; answer: string } | null {
  const own = new Set(e.contexts.map((c) => c.sentence.trim()));
  const forms = [...new Set([e.card.lemma, ...Object.values(e.card.forms || {}), ...e.contexts.map((c) => c.form)].filter(Boolean))].sort((a, b) => b.length - a.length);
  const ok = sentences
    .filter((x) => !own.has(x.trim()))
    .map((x) => {
      for (const f of forms) {
        const c = cloze(x, f);
        if (c) return { sentence: x, ...c };
      }
      return null;
    })
    .filter((x): x is { sentence: string; text: string; answer: string } => !!x);
  if (!ok.length) return null;
  return ok[(e.reviews?.length || 0) % ok.length];
}

/** 没归类的词按话题归类（一次最多 60 个） */
export async function classifyTopics(entries: VocabEntry[]): Promise<number> {
  const todo = entries.filter((e) => !e.topic).slice(0, 60);
  if (!todo.length) return 0;
  const { value } = await callJSON(
    { role: 'fast', purpose: '单词本·话题归类', system: PT.SYSTEM, user: todo.map((e) => e.lemma).join(', ') },
    (j) => vTopics(j, PT.TOPICS),
  );
  let n = 0;
  await db.transaction('rw', db.vocab, async () => {
    for (const e of todo) {
      const t = value[e.lemma.toLowerCase()];
      if (t) {
        await db.vocab.update(e.lemma, { topic: t });
        n++;
      }
    }
  });
  return n;
}

export const FORM_LABELS: Record<string, string> = {
  plural: '复数',
  third: '三单',
  past: '过去式',
  pp: '过去分词',
  ing: '现在分词',
  comparative: '比较级',
  superlative: '最高级',
};

// ---------------- 熟词生义 ----------------
/** 熟词（初中 / 必修词）在句子里用的不是第一个义项 */
export function isRareSense(level: VocabLevel, sense: number | undefined): boolean {
  return (level === '初中' || level === '必修') && (sense ?? 0) > 0;
}
/** 单词本里这个词算不算熟词生义；是的话返回那个义项和原句 */
export function rareSenseOf(e: VocabEntry): { sense?: number; ctx?: VocabContext } | null {
  if (e.tags?.includes('不是熟词生义')) return null;
  const ctx = e.contexts.find((c) => isRareSense(e.level, c.sense));
  if (ctx) return { sense: ctx.sense, ctx };
  if (e.tags?.includes('熟词生义')) {
    const c2 = e.contexts.find((c) => (c.sense ?? 0) > 0) || e.contexts[0];
    return { sense: c2?.sense, ctx: c2 };
  }
  return null;
}
