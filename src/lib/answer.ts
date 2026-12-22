import type { McqKind, Mistake } from './types';
/**
 * 答案标准化与比对（SPEC 4.5：变式题生成答案 vs 独立求解答案）。纯函数，有单元测试。
 * 数值先统一（分数、小数、百分数、科学计数），去掉单位和 LaTeX 包装再比；
 * 多个答案按集合比较；选择题按字母集合比较。
 */

const UNIT_RE = /(?:\\,|\\;|\\ |~|\s)*\\(?:text|mathrm|rm)\{[^}]*\}(?:\^\{?-?\d\}?)?\s*$/;

/** 去掉 LaTeX 包装和空白 */
export function stripLatex(s: string): string {
  let t = s.trim();
  t = t.replace(/^\$+|\$+$/g, '').replace(/\\\(|\\\)|\\\[|\\\]/g, '');
  t = t.replace(/\\left|\\right|\\displaystyle/g, '');
  t = t.replace(/\\[dt]frac/g, '\\frac');
  t = t.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)');
  t = t.replace(/\\sqrt\{([^{}]+)\}/g, 'sqrt($1)');
  t = t.replace(/\\cdot|\\times/g, '*');
  t = t.replace(/\\pi/g, 'π');
  t = t.replace(/\\%/g, '%');
  t = t.replace(/[{}]/g, '');
  t = t.replace(/\s+/g, '');
  return t;
}

/** 字符串 → 数值；不是纯数值返回 null */
export function toNumber(raw: string): number | null {
  let t = stripLatex(raw.trim().replace(/^\$+|\$+$/g, '').replace(UNIT_RE, '')).replace(/，/g, ',').replace(/−/g, '-');
  // 去掉末尾的单位（字母、希腊字母、°、/、^、数字次方组成，前面必须是数字或右括号）
  t = t.replace(/(?<=[\d)])\s*(?:[a-zA-ZΩμ°℃·/^\d]*[a-zA-ZΩμ°℃][a-zA-ZΩμ°℃·/^\d]*)$/, '');
  t = t.replace(/^[a-zA-Z]\w*=/, ''); // x=3
  const pct = t.endsWith('%');
  if (pct) t = t.slice(0, -1);
  t = t.replace(/\*10\^\(?(-?\d+)\)?/, 'e$1');
  let v: number | null = null;
  if (/^[-+]?\d*\.?\d+(?:e[-+]?\d+)?$/i.test(t)) v = Number(t);
  else {
    const m = t.match(/^\(?([-+]?\d*\.?\d+)\)?\/\(?([-+]?\d*\.?\d+)\)?$/);
    if (m && Number(m[2]) !== 0) v = Number(m[1]) / Number(m[2]);
    const n = t.match(/^-\(?(\d*\.?\d+)\)?\/\(?(\d*\.?\d+)\)?$/);
    if (n && Number(n[2]) !== 0) v = -Number(n[1]) / Number(n[2]);
  }
  if (v === null || !Number.isFinite(v)) return null;
  return pct ? v / 100 : v;
}

export function numbersEqual(a: number, b: number): boolean {
  if (a === b) return true;
  const scale = Math.max(Math.abs(a), Math.abs(b), 1e-12);
  return Math.abs(a - b) / scale < 5e-3; // 0.5%：容许保留有效数字的差别
}

/** 选择题：「A、C」「AC」「A,C」→ AC */
export function choiceSet(s: string): string | null {
  const t = s.toUpperCase().replace(/选|答案|[:：\s、，,;；和及]/g, '');
  return /^[A-H]{1,8}$/.test(t) ? [...new Set(t)].sort().join('') : null;
}

function splitParts(s: string): string[] {
  return s
    .split(/[;；]|(?:,|，)(?![^()（）{}]*[)）}])|\n|或/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function normText(s: string): string {
  return stripLatex(s.trim().replace(/^\$+|\$+$/g, '').replace(UNIT_RE, ''))
    .replace(/[。．.，,；;：:、\s]/g, '')
    .toLowerCase();
}

function partEqual(a: string, b: string): boolean {
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na !== null && nb !== null) return numbersEqual(na, nb);
  return normText(a) === normText(b);
}

/** 两个最终答案是否一致 */
export function answersMatch(a: string, b: string): boolean {
  if (!a.trim() || !b.trim()) return false;
  const ca = choiceSet(a);
  const cb = choiceSet(b);
  if (ca && cb) return ca === cb;
  if (partEqual(a, b)) return true;
  const pa = splitParts(a);
  const pb = splitParts(b);
  if (pa.length !== pb.length || pa.length < 2) return false;
  const used = new Set<number>();
  return pa.every((x) => {
    const i = pb.findIndex((y, j) => !used.has(j) && partEqual(x, y));
    if (i < 0) return false;
    used.add(i);
    return true;
  });
}

/** 多选题吗：题型是多选，或者答案不止一个字母 */
export function isMultiChoice(m: Pick<Mistake, 'questionTypeId' | 'answerKey'>): boolean {
  return !!m.questionTypeId?.endsWith('.dux') || (m.answerKey.choice?.length || 0) > 1;
}

/**
 * 多选题错在哪：选了答案里没有的 → 错选（新高考 0 分）；只选了一部分 → 漏选（按比例得分）。
 * 自己标过（mcqKind）以自己的为准；选对了或者信息不够返回 undefined。
 */
export function mcqKindOf(m: Pick<Mistake, 'questionTypeId' | 'answerKey' | 'myChoice' | 'mcqKind'>): McqKind | undefined {
  if (m.mcqKind) return m.mcqKind;
  if (!isMultiChoice(m)) return undefined;
  const key = m.answerKey.choice || [];
  const mine = m.myChoice || [];
  if (!key.length || !mine.length) return undefined;
  if (mine.some((l) => !key.includes(l))) return '错选';
  if (mine.length < key.length) return '漏选';
  return undefined;
}
