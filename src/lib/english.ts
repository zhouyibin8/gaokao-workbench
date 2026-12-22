/**
 * 英语阅读 / 语法填空的纯函数：
 * - 语法填空错空按考点归类（时态、非谓语、词性转换…），复习时先自己归类再填
 * - 长难句拆解按「主干 → 从句 → 修饰成分」分层
 * - 同义替换双向练习的判断
 */
import type { GramCard, Mistake } from './types';

// ---------------- 语法填空考点 ----------------
export const GRAM_CATS = ['时态', '语态', '非谓语', '词性转换', '名词单复数', '比较级', '代词', '冠词', '介词', '连词', '从句引导词', '主谓一致', '其他'] as const;
export type GramCat = (typeof GRAM_CATS)[number];
const CAT_RULES: [GramCat, RegExp][] = [
  ['非谓语', /非谓语|不定式|动名词|现在分词|过去分词|doing|to do|done/],
  ['语态', /被动|语态/],
  ['时态', /时态|过去时|现在时|将来时|完成时|进行时|一般过去|一般现在/],
  ['主谓一致', /主谓一致/],
  ['从句引导词', /从句|引导词|关系代词|关系副词|which|that|what|whose|where|when/],
  ['连词', /连词|并列|转折|but|and|so\b/],
  ['比较级', /比较级|最高级/],
  ['名词单复数', /复数|单数|名词.*(数|s)/],
  ['词性转换', /词性|形容词|副词|名词|动词.*(变|转)|修饰|-ly|派生/],
  ['代词', /代词|反身|物主|宾格/],
  ['冠词', /冠词|\ba\b|\ban\b|\bthe\b/],
  ['介词', /介词|搭配/],
];
/** 按卡片的规则（rule）判断这空考什么；规则里写了「时态：…」这种前缀就直接用 */
export function gramCategory(c: Pick<GramCard, 'rule' | 'answer' | 'hint'> & { cat?: string }): GramCat {
  if (c.cat && (GRAM_CATS as readonly string[]).includes(c.cat)) return c.cat as GramCat;
  const rule = (c.rule || '').trim();
  const head = rule.split(/[：:]/)[0].trim();
  const direct = GRAM_CATS.find((k) => head === k || head.startsWith(k));
  if (direct) return direct;
  for (const [k, re] of CAT_RULES) if (re.test(rule)) return k;
  const a = (c.answer || '').trim().toLowerCase();
  if (!c.hint && /^(a|an|the)$/.test(a)) return '冠词';
  if (!c.hint && /^(in|on|at|for|with|of|to|from|by|about|into)$/.test(a)) return '介词';
  if (!c.hint && /^(which|that|who|whom|whose|what|where|when|why|how|whether)$/.test(a)) return '从句引导词';
  if (c.hint && /ly$/.test(a)) return '词性转换';
  return '其他';
}
/** 复习这张微卡片时，找回它在原题里的那张卡（拿考点） */
export function gramCardOf(card: Mistake, parent?: Mistake): GramCard | undefined {
  return parent?.gramCards?.find((c) => c.cardId === card.id);
}
/** 所有英语语法填空卡按考点分组；错得多的考点排前面 */
export function gramBank(all: Mistake[]): { cat: GramCat; items: { card: GramCard; parent: Mistake; micro?: Mistake; misses: number }[] }[] {
  const byId = new Map(all.map((m) => [m.id, m]));
  const groups = new Map<GramCat, { card: GramCard; parent: Mistake; micro?: Mistake; misses: number }[]>();
  for (const p of all) {
    if (p.deletedAt || !p.gramCards?.length) continue;
    for (const card of p.gramCards) {
      const micro = card.cardId ? byId.get(card.cardId) : undefined;
      const misses = (micro?.reviews || []).filter((r) => !r.correct).length;
      const k = gramCategory(card);
      groups.set(k, [...(groups.get(k) || []), { card, parent: p, micro, misses }]);
    }
  }
  const score = (xs: { misses: number }[]) => xs.length + xs.reduce((a, b) => a + b.misses, 0);
  return [...groups.entries()].map(([cat, items]) => ({ cat, items })).sort((a, b) => score(b.items) - score(a.items));
}

// ---------------- 长难句分层 ----------------
export interface Breakdown {
  trunk: string;
  parts: { text: string; role: string }[];
  translation: string;
}
/** 拆解文字（「主干：…」「- 片段 → 成分」「译：…」）读回结构 */
export function parseBreakdown(text: string): Breakdown | null {
  if (!text?.trim()) return null;
  let trunk = '';
  let translation = '';
  const parts: Breakdown['parts'] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^主干[：:]\s*(.+)$/))) trunk = m[1].trim();
    else if ((m = line.match(/^(?:译|翻译)[：:]\s*(.+)$/))) translation = m[1].trim();
    else if ((m = line.match(/^[-•*]\s*(.+?)\s*(?:→|->|=>)\s*(.+)$/))) parts.push({ text: m[1].trim(), role: m[2].trim() });
  }
  return trunk || parts.length ? { trunk, parts, translation } : null;
}
/** 成分属于哪一层：1 = 从句，2 = 其他修饰（非谓语、介词短语、插入语、同位语…） */
export function layerOf(role: string): 1 | 2 {
  return /从句/.test(role) ? 1 : 2;
}
export interface LayerSeg {
  text: string;
  /** 0 = 主干和骨架，1 = 从句，2 = 修饰成分 */
  layer: 0 | 1 | 2;
  role?: string;
}
/**
 * 把句子切成段，每段标是哪一层。从句先标，修饰成分后标（从句里的修饰成分算第 2 层）。
 * 找不到原文的成分就跳过。
 */
export function sentenceLayers(sentence: string, b: Breakdown): LayerSeg[] {
  const n = sentence.length;
  const layer = new Array<0 | 1 | 2>(n).fill(0);
  const role = new Array<string | undefined>(n).fill(undefined);
  const lower = sentence.toLowerCase();
  const ordered = [...b.parts].sort((x, y) => layerOf(x.role) - layerOf(y.role) || y.text.length - x.text.length);
  for (const p of ordered) {
    const t = p.text.replace(/[.…]+$/, '').trim();
    if (t.length < 2) continue;
    const at = lower.indexOf(t.toLowerCase());
    if (at < 0) continue;
    const L = layerOf(p.role);
    for (let i = at; i < at + t.length; i++) {
      if (L >= layer[i]) {
        layer[i] = L;
        role[i] = p.role;
      }
    }
  }
  const out: LayerSeg[] = [];
  for (let i = 0; i < n; i++) {
    const last = out[out.length - 1];
    if (last && last.layer === layer[i] && last.role === role[i]) last.text += sentence[i];
    else out.push({ text: sentence[i], layer: layer[i], role: role[i] });
  }
  return out;
}

// ---------------- 同义替换双向练习 ----------------
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** 写出来的和答案差不多就算对（忽略大小写标点；实词大部分都对上） */
export function pairClose(input: string, answer: string): boolean {
  const a = norm(answer);
  const x = norm(input);
  if (!x) return false;
  if (a === x) return true;
  const stop = new Set(['a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'to', 'of', 'and', 'or', 'sth', 'sb']);
  const aw = a.split(' ').filter((w) => !stop.has(w));
  const xw = new Set(x.split(' '));
  if (!aw.length) return false;
  return aw.filter((w) => xw.has(w)).length / aw.length >= 0.75;
}
