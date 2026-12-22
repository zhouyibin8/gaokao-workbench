/**
 * 课程目录（知识树）的大纲格式 → 节点列表。
 *
 * 大纲格式（data/curriculum/src/*.txt）：
 *   # 课程名 {key=core}            第 1 层，必须写 key
 *   ## 章 {key=func}               第 2 层；「第X章」可自动生成 key，其他必须写
 *   ### 题型一：……                 「题型N / 模型N / 基本功N / 第X节 / 课次编码 / 选必N 第X节 / 直播 第X节」自动生成 key
 *   #### 模型一：……
 * 行尾 {k=v; k=v} 是附加信息（日期、课本对应册、讲义页码等）。
 *
 * 节点 id 由各层 key 拼成，例如 ma.core.func.t01.b01。id 一旦被错题引用就不要改：
 * 改名字没关系（id 不变），但不要改 key，也不要把节点挪到别的父节点下。
 */
export type Subject = '语文' | '数学' | '英语' | '物理' | '化学' | '生物';

export interface CurriculumNode {
  id: string;
  subject: Subject;
  parentId: string | null;
  depth: number; // 1 = 课程
  kind: string;
  name: string;
  order: number; // 在兄弟节点中的顺序，从 1 开始
  meta?: Record<string, string | number | boolean>;
}

export interface OutlineConfig {
  subject: Subject;
  prefix: string; // id 前缀，如 ma
  kinds: string[]; // 每层的类型名，下标 0 = 第 1 层
}

const CN: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 中文数字（≤99）或阿拉伯数字 → number */
export function cnNum(s: string): number {
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '十') return 10;
  const m = s.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) return (m[1] ? CN[m[1]] : 1) * 10 + (m[2] ? CN[m[2]] : 0);
  if (s.length === 1 && s in CN) return CN[s];
  throw new Error(`无法识别的数字：${s}`);
}

const pad = (n: number) => String(n).padStart(2, '0');
const NUM = '[零一二两三四五六七八九十\\d]+';

/** 由名称推出 key 与附加信息；推不出返回 null */
export function deriveKey(name: string): { key: string; name?: string; meta?: Record<string, string | number> } | null {
  let m: RegExpMatchArray | null;
  if ((m = name.match(new RegExp(`^题型(${NUM})`)))) return { key: `t${pad(cnNum(m[1]))}` };
  if ((m = name.match(new RegExp(`^模型(${NUM})`)))) return { key: `m${pad(cnNum(m[1]))}` };
  if ((m = name.match(new RegExp(`^基本功(${NUM})`)))) return { key: `b${pad(cnNum(m[1]))}` };
  if ((m = name.match(new RegExp(`^第(${NUM})章`)))) return { key: `c${pad(cnNum(m[1]))}` };
  if ((m = name.match(new RegExp(`^第(${NUM})节`)))) return { key: `s${pad(cnNum(m[1]))}` };
  if ((m = name.match(/^(\d+(?:\.\d+)+)\s+(.+)$/))) return { key: `l${m[1].replace(/\./g, '-')}`, name: m[2], meta: { code: m[1] } };
  if ((m = name.match(/^选必([123])(赠课)?\s*第(\d+)节\s+(.+)$/)))
    return { key: `xb${m[1]}${m[2] ? 'g' : ''}-${pad(Number(m[3]))}`, name: m[4], meta: { book: `选必${m[1]}`, lesson: Number(m[3]) } };
  if ((m = name.match(/^直播\s*第(\d+)节\s+(.+)$/))) return { key: `live-${pad(Number(m[1]))}`, name: m[2], meta: { lesson: Number(m[1]) } };
  return null;
}

function parseMeta(s: string): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const part of s.split(/[;；]/)) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = /^\d+$/.test(v) ? Number(v) : v;
  }
  return out;
}

export function parseOutline(text: string, cfg: OutlineConfig): CurriculumNode[] {
  const nodes: CurriculumNode[] = [];
  const stack: CurriculumNode[] = []; // stack[d-1] = 当前第 d 层节点
  const childCount = new Map<string, number>();
  const ids = new Set<string>();
  text.split(/\r?\n/).forEach((raw, lineNo) => {
    const line = raw.trim();
    if (!line || line.startsWith('//')) return;
    const hm = line.match(/^(#+)\s*(.+)$/);
    if (!hm) throw new Error(`第 ${lineNo + 1} 行：每行必须以 # 开头：${line}`);
    const depth = hm[1].length;
    if (depth > stack.length + 1) throw new Error(`第 ${lineNo + 1} 行：层级跳跃（上一层不存在）：${line}`);
    if (depth > cfg.kinds.length) throw new Error(`第 ${lineNo + 1} 行：层级太深：${line}`);
    let body = hm[2];
    let meta: Record<string, string | number | boolean> = {};
    const mm = body.match(/^(.*?)\s*\{([^{}]*)\}\s*$/);
    if (mm) {
      body = mm[1];
      meta = parseMeta(mm[2]);
    }
    let name = body.trim();
    let key = typeof meta.key === 'string' ? meta.key : undefined;
    delete meta.key;
    if (!key) {
      const d = deriveKey(name);
      if (!d) throw new Error(`第 ${lineNo + 1} 行：无法自动生成 key，请在行尾写 {key=...}：${line}`);
      key = d.key;
      if (d.name) name = d.name;
      if (d.meta) meta = { ...d.meta, ...meta };
    }
    if (!/^[a-z0-9-]+$/.test(key)) throw new Error(`第 ${lineNo + 1} 行：key 只能用小写字母、数字和横线：${key}`);
    if (/直播讲/.test(name)) meta.live = true;
    stack.length = depth - 1;
    const parent = stack[depth - 2] || null;
    const id = parent ? `${parent.id}.${key}` : `${cfg.prefix}.${key}`;
    if (ids.has(id)) throw new Error(`第 ${lineNo + 1} 行：id 重复：${id}`);
    ids.add(id);
    const pid = parent?.id ?? '';
    const order = (childCount.get(pid) || 0) + 1;
    childCount.set(pid, order);
    const node: CurriculumNode = { id, subject: cfg.subject, parentId: parent?.id ?? null, depth, kind: cfg.kinds[depth - 1], name, order };
    if (Object.keys(meta).length) node.meta = meta;
    nodes.push(node);
    stack.push(node);
  });
  return nodes;
}

export const OUTLINES: Record<string, OutlineConfig> = {
  math: { subject: '数学', prefix: 'ma', kinds: ['course', 'chapter', 'type', 'model'] },
  physics: { subject: '物理', prefix: 'ph', kinds: ['course', 'chapter', 'lesson'] },
  chemistry: { subject: '化学', prefix: 'ch', kinds: ['course', 'term', 'lesson'] },
  biology: { subject: '生物', prefix: 'bi', kinds: ['course', 'chapter', 'section', 'lesson'] },
  chinese: { subject: '语文', prefix: 'zh', kinds: ['course', 'module', 'part', 'point'] },
  english: { subject: '英语', prefix: 'en', kinds: ['course', 'module', 'point'] },
};
