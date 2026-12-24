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
import type { DictCard, DictCacheRow, SpellErr, SrsTrack, VocabContext, VocabEntry, VocabLevel, VocabMode, VocabRating } from './types';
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
 * 查词卡里继续查词：只有点到成句的英文（课本例句、原句）才带上句子去判断义项；
 * 释义、搭配、词形里蹦出来的那几个词不传句子，免得白问一次「本句用的是哪个意思」。
 */
export function sentenceForLookup(s: string): string {
  const t = s.trim();
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  const dense = t.replace(/\s+/g, '').length;
  return /[.!?]/.test(t) && latin >= 10 && dense > 0 && latin / dense >= 0.7 ? t : '';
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
/**
 * 加进单词本。按词义收藏：ctx.sense 是这次收的是第几个意思，每个意思单独记掌握状态；
 * 同一个词查到新意思会多一条复习线，老意思的进度不动。没有句子也可以只收一个意思。
 */
export async function addToVocab(card: DictCard, level: VocabLevel, ctx?: Partial<Omit<VocabContext, 'addedAt'>>): Promise<VocabEntry> {
  const lemma = card.lemma.toLowerCase();
  const now = Date.now();
  const sense = Math.max(0, Math.min(ctx?.sense ?? 0, Math.max(0, card.senses.length - 1)));
  const fresh: SrsTrack = { step: 0, nextReviewAt: dayStart(now, 1) };
  return db.transaction('rw', db.vocab, async () => {
    const cur = await db.vocab.get(lemma);
    const context: VocabContext[] = ctx?.sentence ? [{ sentence: ctx.sentence, form: ctx.form || card.word, source: ctx.source, sense, addedAt: now }] : [];
    if (cur) {
      const has = cur.contexts.some((c) => c.sentence === ctx?.sentence);
      const tracks = trackMap(cur);
      if (!tracks[sense]) tracks[sense] = fresh;
      const next = withTracks({ ...cur, card: { ...card, word: card.lemma }, contexts: has ? cur.contexts : [...cur.contexts, ...context] }, tracks);
      await db.vocab.put(next);
      return next;
    }
    const e: VocabEntry = { lemma, card: { ...card, word: card.lemma }, level, contexts: context, addedAt: now, srs: fresh, senseSrs: { [sense]: fresh }, reviews: [] };
    await db.vocab.put(e);
    return e;
  });
}

/** 单词的复习间隔（天）：比错题短一点，前几次更密 */
export const VOCAB_INTERVALS = [1, 2, 4, 7, 15, 30, 60];

/** 老数据（没有 senseSrs）：只有一条线，算在第一条原句的义项上 */
export function primarySense(e: Pick<VocabEntry, 'contexts'>): number {
  return e.contexts[0]?.sense ?? 0;
}
export function trackMap(e: Pick<VocabEntry, 'senseSrs' | 'srs' | 'contexts'>): Record<string, SrsTrack> {
  return e.senseSrs && Object.keys(e.senseSrs).length ? { ...e.senseSrs } : { [primarySense(e)]: { ...e.srs } };
}
/** 收藏的每个义项和它的复习进度，按义项顺序 */
export function senseTracks(e: Pick<VocabEntry, 'senseSrs' | 'srs' | 'contexts'>): ({ sense: number } & SrsTrack)[] {
  return Object.entries(trackMap(e))
    .map(([k, t]) => ({ sense: Number(k), ...t }))
    .sort((a, b) => a.sense - b.sense);
}
/** 整个词的 srs = 最早到期的那个义项（排队、显示「第几轮」用） */
function withTracks(e: VocabEntry, tracks: Record<string, SrsTrack>): VocabEntry {
  const list = Object.values(tracks);
  const first = list.reduce((a, b) => (b.nextReviewAt < a.nextReviewAt ? b : a));
  return { ...e, senseSrs: tracks, srs: { ...first } };
}
/** 这次复习考哪个意思：到期的里最早的；都没到期就最早的那个 */
export function dueSense(e: Pick<VocabEntry, 'senseSrs' | 'srs' | 'contexts'>, now = Date.now()): { sense: number } & SrsTrack {
  const ts = senseTracks(e);
  return ts.reduce((a, b) => (b.nextReviewAt < a.nextReviewAt ? b : a), ts[0]);
}
/** 取消收藏某个意思（至少留一个） */
export function dropSense(e: VocabEntry, sense: number): VocabEntry {
  const tracks = trackMap(e);
  if (Object.keys(tracks).length <= 1) return e;
  delete tracks[sense];
  return withTracks(e, tracks);
}

/**
 * 记一次复习。会 → 升一档；认识但慢 → 不升档，间隔减半（至少 2 天）；半会 → 不升档，明天再来；错 → 清零。
 * 只改这次考的那个义项（opts.sense），别的意思进度不动。
 */
export function applyVocabReview(
  e: VocabEntry,
  mode: VocabMode,
  correct: boolean,
  at: number,
  rating?: VocabRating,
  opts: { sense?: number; err?: SpellErr; typed?: string; answer?: string } = {},
): VocabEntry {
  const tracks = trackMap(e);
  const sense = opts.sense !== undefined && tracks[opts.sense] ? opts.sense : dueSense(e, at).sense;
  const cur = tracks[sense];
  const half = rating === '半会';
  const slow = rating === '慢';
  let step: number;
  let days: number;
  if (!correct) (step = 0), (days = 1);
  else if (half) (step = cur.step), (days = 1);
  else if (slow) (step = cur.step), (days = cur.step ? Math.max(2, Math.ceil(VOCAB_INTERVALS[cur.step - 1] / 2)) : 1);
  else (step = Math.min(cur.step + 1, VOCAB_INTERVALS.length)), (days = VOCAB_INTERVALS[step - 1]);
  tracks[sense] = { step, nextReviewAt: dayStart(at, days) };
  const review: VocabEntry['reviews'][number] = { at, mode, correct, rating, sense };
  if (opts.err) review.err = opts.err;
  if (opts.typed) review.typed = opts.typed;
  if (opts.answer) review.answer = opts.answer;
  return { ...withTracks(e, tracks), reviews: [...e.reviews, review] };
}

/** 选复习方式：新词先看词说义，熟一点看义拼写，有原句的穿插挖空，有搭配的穿插搭配挖空 */
export function modeFor(e: VocabEntry, step = dueSense(e).step): VocabMode {
  const colloc = !!collocationCloze(e);
  if (e.card.isPhrase) return step >= 2 ? (colloc && step % 2 === 0 ? '搭配挖空' : e.contexts.length ? '原句挖空' : colloc ? '搭配挖空' : '看词说义') : '看词说义';
  if (step <= 1) return '看词说义';
  if (colloc && step % 3 === 2) return '搭配挖空';
  if (e.contexts.length && step % 2 === 1) return '原句挖空';
  return '看义拼写';
}

// ---------------- 固定搭配挖空 ----------------
/** 搭配里要考的小词：介词、副词小品词、不定式 to */
const PARTICLES = new Set(
  'about above across after against along among around as at before behind below beneath beside between beyond by down during except for from in into like near of off on onto out outside over past since through throughout to toward towards under until up upon with within without away back forward together apart'.split(' '),
);
/**
 * 固定搭配挖空：从查词卡的搭配里挑一个（按复习次数轮换），挖掉介词 / 小品词；短语词条挖它自己里的介词。
 * 没有可挖的小词就挖掉中心词以外的部分。返回 null 表示这个词没有能考的搭配。
 */
export function collocationCloze(e: Pick<VocabEntry, 'card' | 'reviews' | 'lemma'>): { text: string; answer: string; zh: string; phrase: string } | null {
  const own = new Set([e.card.lemma.toLowerCase(), ...Object.values(e.card.forms || {}).map((f) => f.toLowerCase())]);
  const pool = e.card.isPhrase ? [{ phrase: e.card.lemma, zh: e.card.senses[0]?.zh || '' }, ...e.card.collocations] : e.card.collocations;
  const ok = pool
    .map((c) => {
      const words = c.phrase.trim().split(/\s+/);
      if (words.length < 2) return null;
      const lower = words.map((w) => w.toLowerCase().replace(/[^a-z']/g, ''));
      if (!e.card.isPhrase && !lower.some((w) => own.has(w))) return null;
      let blank = lower.map((w, i) => PARTICLES.has(w) && !(own.has(w) && !e.card.isPhrase) && i > 0);
      if (!blank.some(Boolean)) blank = lower.map((w) => !own.has(w) && !['sb', 'sth', "one's", 'oneself', 'doing', 'do'].includes(w));
      if (!blank.some(Boolean) || blank.every(Boolean)) return null;
      const answer = words.filter((_, i) => blank[i]).join(' ');
      const text = words.map((w, i) => (blank[i] ? '____' : w)).join(' ').replace(/(____ )+____/g, '____');
      return { text, answer, zh: c.zh, phrase: c.phrase };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  if (!ok.length) return null;
  return ok[(e.reviews?.length || 0) % ok.length];
}

// ---------------- 拼写错误归因 ----------------
const VOWELS = new Set('aeiouy');
/** 看拼错的是哪一类：词形（写了别的形式）/ 双写 / 字母顺序 / 漏字母 / 多字母 / 元音 / 写错字母 / 其他 */
export function spellError(input: string, answer: string, forms: string[] = []): { kind: SpellErr; detail: string } | null {
  const a = answer.trim().toLowerCase();
  const x = input.trim().toLowerCase().replace(/[’‘]/g, "'");
  if (!x || x === a) return null;
  if (forms.some((f) => f && f.toLowerCase() === x)) return { kind: '词形', detail: `写成了 ${x}，这里要用 ${a}` };
  const undouble = (w: string) => w.replace(/(\w)\1+/g, '$1');
  if (undouble(a) === undouble(x)) return { kind: '双写', detail: x.length < a.length ? '该双写的字母没双写' : '不该双写的双写了' };
  if (x.length === a.length && [...x].sort().join('') === [...a].sort().join('')) {
    const i = [...a].findIndex((c, k) => c !== x[k]);
    return { kind: '字母顺序', detail: `顺序错了（${a.slice(i, i + 2)} 写成 ${x.slice(i, i + 2)}）` };
  }
  const sub = (s: string, t: string) => {
    let j = 0;
    for (const c of t) if (c === s[j]) j++;
    return j === s.length;
  };
  const diff = (long: string, short: string) => {
    const out: string[] = [];
    let j = 0;
    for (const c of long) if (c === short[j]) j++;
    else out.push(c);
    return out.join('');
  };
  if (x.length < a.length && sub(x, a)) return { kind: '漏字母', detail: `漏了 ${diff(a, x)}` };
  if (x.length > a.length && sub(a, x)) return { kind: '多字母', detail: `多写了 ${diff(x, a)}` };
  if (x.length === a.length) {
    const ks = [...a].map((c, k) => k).filter((k) => a[k] !== x[k]);
    if (ks.every((k) => VOWELS.has(a[k]) && VOWELS.has(x[k]))) return { kind: '元音', detail: ks.map((k) => `${a[k]} 写成 ${x[k]}`).join('，') };
    if (ks.length <= 2) return { kind: '写错字母', detail: ks.map((k) => `${a[k]} 写成 ${x[k]}`).join('，') };
  }
  return { kind: '其他', detail: '' };
}
/** 单词本里拼写错误按类型统计（最近 days 天） */
export function spellStats(all: VocabEntry[], now = Date.now(), days = 60): { kind: SpellErr; n: number; words: string[] }[] {
  const m = new Map<SpellErr, { n: number; words: string[] }>();
  for (const e of all)
    for (const r of e.reviews)
      if (r.err && now - r.at <= days * 86400000) {
        const x = m.get(r.err) || { n: 0, words: [] };
        x.n++;
        if (!x.words.includes(e.lemma)) x.words.push(e.lemma);
        m.set(r.err, x);
      }
  return [...m.entries()].map(([kind, x]) => ({ kind, ...x })).sort((a, b) => b.n - a.n);
}

// ---------------- 词族 ----------------
export type FamilyPos = '名词' | '动词' | '形容词' | '副词' | '其他';
export const FAMILY_POS: FamilyPos[] = ['名词', '动词', '形容词', '副词', '其他'];
export function posClass(pos: string): FamilyPos {
  const p = pos.trim().toLowerCase();
  if (/^adv/.test(p)) return '副词';
  if (/^(adj|a\.)/.test(p)) return '形容词';
  if (/^(v|vt|vi)\b|^v\./.test(p)) return '动词';
  if (/^n/.test(p)) return '名词';
  return '其他';
}
/** 词族：原词 + 派生词按词性归到一起（名词 / 动词 / 形容词 / 副词） */
export function wordFamily(card: DictCard): { pos: FamilyPos; words: { word: string; zh: string; self: boolean }[] }[] {
  const out = new Map<FamilyPos, { word: string; zh: string; self: boolean }[]>();
  const add = (pos: FamilyPos, word: string, zh: string, self: boolean) => {
    const xs = out.get(pos) || [];
    if (!xs.some((x) => x.word.toLowerCase() === word.toLowerCase())) xs.push({ word, zh, self });
    out.set(pos, xs);
  };
  if (!card.isPhrase) for (const s of card.senses) add(posClass(s.pos), card.lemma, s.zh, true);
  for (const d of card.derivatives) add(posClass(d.pos), d.word, d.zh, false);
  return FAMILY_POS.filter((p) => out.has(p)).map((pos) => ({ pos, words: out.get(pos)! }));
}
/** 单词本里和这个词同词族的其他词（对方的派生词里有我，或我的派生词里有对方） */
export function familyInBook(e: VocabEntry, all: VocabEntry[]): VocabEntry[] {
  const mine = new Set(e.card.derivatives.map((d) => d.word.toLowerCase()));
  return all.filter((o) => o.lemma !== e.lemma && (mine.has(o.lemma) || o.card.derivatives.some((d) => d.word.toLowerCase() === e.lemma)));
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
  if (!form.trim()) return null;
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
