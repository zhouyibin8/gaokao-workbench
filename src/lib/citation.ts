/**
 * 生物出处校验（SPEC 5.4，改为联网搜索后仍保留）：
 * 解析 AI 输出里的【必修1 第3章第2节】，核对册、章、节在人教版目录里存在。
 * 不存在的出处标黄，提醒「可能是编的」。纯函数，有单元测试。
 */
import toc from '../../data/textbook/biology-pep2019.json';
import { cnNum } from './curriculum/outline';

interface Book {
  id: string;
  name: string;
  chapters: { n: number; name: string; sections: string[] }[];
}
export const BIO_BOOKS = (toc as { books: Book[] }).books;

export interface ParsedCitation {
  raw: string;
  book: string;
  chapter: number;
  section?: number;
  page?: number;
  /** page：只写了册和书页（本机课本包核对原文）；chapter：写到章节（核对目录） */
  kind: 'page' | 'chapter';
  /** 出处前面那句话（核对原文用） */
  claim: string;
  valid: boolean;
  /** 校验通过时的章节名，如「细胞的基本结构 › 细胞器之间的分工合作」 */
  title?: string;
  problem?: string;
}

const NUM = '[一二三四五六七八九十两\\d]+';
const CITE_RE = new RegExp(
  `【\\s*(必修\\s*[12一二]|选择性必修\\s*[123一二三]|选必\\s*[123一二三])\\s*(?:第\\s*(${NUM})\\s*章)?\\s*(?:第\\s*(${NUM})\\s*节)?\\s*(?:[,，]?\\s*(?:p\\.?|P\\.?|第)\\s*(\\d+)\\s*页?)?\\s*】`,
  'g',
);
export const NOT_COVERED = '【课本未涉及】';

export function normalizeBook(s: string): string {
  const t = s.replace(/\s+/g, '').replace(/[一二三]/, (c) => String('一二三'.indexOf(c) + 1));
  return t.replace(/^选必/, '选择性必修');
}

export function checkCitation(book: string, chapter: number, section?: number): Pick<ParsedCitation, 'valid' | 'title' | 'problem'> {
  const b = BIO_BOOKS.find((x) => x.id === book);
  if (!b) return { valid: false, problem: `没有「${book}」这一册` };
  const c = b.chapters.find((x) => x.n === chapter);
  if (!c) return { valid: false, problem: `${book}没有第${chapter}章（共 ${b.chapters.length} 章）` };
  if (section === undefined) return { valid: true, title: c.name };
  const s = c.sections[section - 1];
  if (!s) return { valid: false, problem: `${book}第${chapter}章没有第${section}节（共 ${c.sections.length} 节）` };
  return { valid: true, title: `${c.name} › ${s}` };
}

export function parseCitations(text: string): ParsedCitation[] {
  const out: ParsedCitation[] = [];
  let last = 0;
  for (const m of text.matchAll(CITE_RE)) {
    const book = normalizeBook(m[1]);
    // 出处前面那句话：从上一个出处（或句号）之后到这里
    const before = text.slice(last, m.index).replace(/【[^】]*】/g, '');
    const claim = (before.split(/[。！？\n]/).filter((x) => x.trim()).pop() || '').trim();
    last = m.index! + m[0].length;
    const page = m[4] ? Number(m[4]) : undefined;
    if (!m[2]) {
      if (page) out.push({ raw: m[0], book, chapter: 0, page, kind: 'page', claim, valid: true, title: `${book} 第${page}页` });
      else out.push({ raw: m[0], book, chapter: 0, kind: 'chapter', claim, valid: false, problem: '出处没写到章或页' });
      continue;
    }
    const chapter = cnNum(m[2]);
    const section = m[3] ? cnNum(m[3]) : undefined;
    out.push({ raw: m[0], book, chapter, section, page, kind: 'chapter', claim, ...checkCitation(book, chapter, section) });
  }
  return out;
}

/** 生物知识陈述里有没有出处（或明确标了课本未涉及） */
export function hasCitationOrNotCovered(text: string): boolean {
  return text.includes(NOT_COVERED) || parseCitations(text).length > 0;
}
