/**
 * 语文专项：选择题的设误陷阱、主观题的踩点维度、默写。
 * 陷阱类型和维度是高考阅读题常见的命题设误方式 / 答题角度，学生自己勾，用来在看板上看「最常掉进哪种坑」。
 */
import type { Mistake } from './types';

export const TRAPS = ['偷换概念', '以偏概全', '因果倒置', '强加因果', '无中生有', '已然未然', '范围扩大 / 缩小', '绝对化', '张冠李戴', '曲解文意', '错解词义', '手法误判'] as const;

export const TRAP_HINT: Record<string, string> = {
  偷换概念: '把原文的 A 换成了相近的 B',
  以偏概全: '部分说成全部、个别说成普遍',
  因果倒置: '原因和结果反过来',
  强加因果: '原文没有因果关系，选项加了「因为 / 所以」',
  无中生有: '原文没有的信息',
  已然未然: '「可能 / 将要」说成「已经」，或反过来',
  '范围扩大 / 缩小': '限定词被删掉或加上',
  绝对化: '「一定 / 都 / 完全」',
  张冠李戴: '甲的观点、事迹安到乙身上',
  曲解文意: '理解偏了原文意思',
  错解词义: '文言实词、虚词解释错',
  手法误判: '修辞、表现手法认错',
};

/** 主观题踩点维度：按题型给常见的答题角度 */
export function dimsFor(m: Pick<Mistake, 'questionTypeId'>): string[] {
  const t = m.questionTypeId || '';
  if (t === 'qt.yw.gd.sg') return ['手法（修辞 / 表达方式 / 表现手法）', '内容（写了什么）', '情感（诗人情感）', '效果 / 作用', '结构（照应 / 铺垫）', '语言风格'];
  if (t === 'qt.yw.xdw.wx') return ['人物形象', '情节作用', '环境作用', '表现手法', '主旨', '语言特色', '结构作用', '读者感受'];
  if (t === 'qt.yw.gd.wyw') return ['关键实词', '虚词', '特殊句式', '语句通顺', '概括要点'];
  if (t === 'qt.yw.xdw.xx') return ['概括要点', '论证方法', '论证结构', '观点态度', '材料关系'];
  if (t === 'qt.yw.yy') return ['语境衔接', '句式', '修辞', '标点', '表达效果'];
  return ['内容', '手法', '情感 / 观点', '效果 / 作用', '结构', '语言'];
}

export function isDictation(m: Pick<Mistake, 'subject' | 'questionTypeId'>): boolean {
  return m.subject === '语文' && m.questionTypeId === 'qt.yw.gd.mx';
}

/** 统计：每种陷阱 / 维度出现多少次（从多到少） */
export function tally(ms: Mistake[], pick: (m: Mistake) => string[] | undefined): [string, number][] {
  const c = new Map<string, number>();
  for (const m of ms) for (const x of pick(m) || []) c.set(x, (c.get(x) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1]);
}

/** 默写小测选题：没测过的先来，然后上次错的，然后最久没测的；最多 n 道 */
export function pickDictation(ms: Mistake[], n = 10): Mistake[] {
  const last = (m: Mistake) => m.reviews.filter((r) => r.kind === '抽查').slice(-1)[0];
  const rank = (m: Mistake) => {
    const r = last(m);
    if (!r) return [0, m.createdAt];
    return [r.correct ? 2 : 1, r.at];
  };
  return ms
    .filter((m) => isDictation(m) && !m.deletedAt)
    .sort((a, b) => {
      const [ra, ta] = rank(a);
      const [rb, tb] = rank(b);
      return ra - rb || ta - tb;
    })
    .slice(0, n);
}
