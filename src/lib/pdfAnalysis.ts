/** PDF 体检的纯函数部分（可单测）：文字层判定、章节标题识别、印刷页码偏移推断。 */

export interface PageTextStat {
  pageIndex: number; // 1-based PDF 页码
  chars: number; // 非空白字符数
  cjk: number; // 汉字数
  text: string;
}

export function statText(pageIndex: number, text: string): PageTextStat {
  const compact = text.replace(/\s+/g, '');
  const cjk = (compact.match(/[\u4e00-\u9fff]/g) || []).length;
  return { pageIndex, chars: Array.from(compact).length, cjk, text };
}

export type PdfKind = '文字版' | '扫描版' | '文字层疑似乱码' | '混合';

/**
 * 判断 PDF 类型：
 *  - 大部分页面几乎没有文字 → 扫描版（需要 OCR）
 *  - 有文字但汉字占比极低 → 可能是字体编码问题导致的乱码（中文教材 PDF 常见）
 */
export function classifyPdf(stats: PageTextStat[]): { kind: PdfKind; textPages: number; avgChars: number; cjkRatio: number } {
  const textPages = stats.filter((s) => s.chars >= 40).length;
  const total = stats.reduce((a, s) => a + s.chars, 0);
  const cjk = stats.reduce((a, s) => a + s.cjk, 0);
  const avgChars = stats.length ? total / stats.length : 0;
  const cjkRatio = total ? cjk / total : 0;
  const frac = stats.length ? textPages / stats.length : 0;
  let kind: PdfKind;
  if (frac < 0.2) kind = '扫描版';
  else if (cjkRatio < 0.3) kind = '文字层疑似乱码';
  else if (frac < 0.7) kind = '混合';
  else kind = '文字版';
  return { kind, textPages, avgChars, cjkRatio };
}

const CN_NUM = '一二三四五六七八九十';
export const CHAPTER_RE = new RegExp(`^\\s*第\\s*([${CN_NUM}\\d]+)\\s*章\\s*(\\S.{0,30})?$`);
export const SECTION_RE = new RegExp(`^\\s*第\\s*([${CN_NUM}\\d]+)\\s*节\\s*(\\S.{0,30})?$`);

export interface Heading {
  level: 'chapter' | 'section';
  num: string;
  title: string;
  page: number;
}

/** 目录页：有「目录」字样，或一页里出现 3 个以上章节标题 */
export function isTocPage(lines: string[]): boolean {
  if (lines.some((l) => /^\s*目\s*录\s*$/.test(l))) return true;
  return lines.filter((l) => CHAPTER_RE.test(l.trim()) || SECTION_RE.test(l.trim())).length >= 3;
}

/** 从每页的文本行里找「第X章 / 第X节」标题。跳过目录页；每个编号只保留第一次出现（过滤页眉里的重复）。 */
export function findHeadings(pages: { page: number; lines: string[] }[]): Heading[] {
  const out: Heading[] = [];
  const seen = new Set<string>();
  let chapter = '';
  for (const p of pages) {
    if (isTocPage(p.lines)) continue;
    for (const line of p.lines) {
      const l = line.trim();
      let m = l.match(CHAPTER_RE);
      if (m) {
        const key = `c${m[1]}`;
        chapter = m[1];
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ level: 'chapter', num: m[1], title: (m[2] || '').trim(), page: p.page });
        }
        continue;
      }
      m = l.match(SECTION_RE);
      if (m) {
        const key = `c${chapter}s${m[1]}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ level: 'section', num: m[1], title: (m[2] || '').trim(), page: p.page });
        }
      }
    }
  }
  return out;
}

/**
 * 推断「印刷页码 = PDF 页码 − offset」。
 * 输入：每页在页眉/页脚找到的纯数字候选。返回最常见的偏移及其支持率。
 */
export function inferPageOffset(samples: { page: number; numbers: number[] }[]): { offset: number; support: number; sampled: number } | null {
  const votes = new Map<number, number>();
  let sampled = 0;
  for (const s of samples) {
    if (!s.numbers.length) continue;
    sampled++;
    const offs = new Set(s.numbers.filter((n) => n > 0 && n < 1000).map((n) => s.page - n));
    for (const o of offs) votes.set(o, (votes.get(o) || 0) + 1);
  }
  if (!sampled) return null;
  let best: [number, number] | null = null;
  for (const [o, v] of votes) if (!best || v > best[1]) best = [o, v];
  if (!best) return null;
  return { offset: best[0], support: best[1] / sampled, sampled };
}
