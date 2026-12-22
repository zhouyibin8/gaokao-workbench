/**
 * 生物课本原文的限定词：「主要」「一定」「仅」「直接」「通常」这类词一改，判断题的对错就变了。
 * 看课本原文时把它们标出来（波浪下划线），提醒读的时候别略过。
 */
export const QUALIFIERS = [
  '不一定', '一定', '主要', '仅仅', '只有', '只能', '唯一', '直接', '间接', '通常', '一般', '往往', '大多数', '绝大多数', '大多', '多数', '少数', '所有', '全部', '都', '必须', '可能', '几乎', '基本上', '首先', '最终', '大部分', '部分', '仅',
];
// 长的放前面（「不一定」先于「一定」，「绝大多数」先于「大多数」）
const RE = new RegExp(`(${[...QUALIFIERS].sort((a, b) => b.length - a.length).join('|')})`, 'g');

/** 切成 [文字, 是不是限定词] 段 */
export function splitQualifiers(text: string): [string, boolean][] {
  const out: [string, boolean][] = [];
  let at = 0;
  for (const m of text.matchAll(RE)) {
    const i = m.index!;
    // 「部分」只在「一部分 / 部分 + 名词」作限定时有意义；排在「组成部分」「大部分」里的不算（大部分单独匹配）
    if (m[1] === '部分' && /[成组]$/.test(text.slice(Math.max(0, i - 1), i))) continue;
    if (i > at) out.push([text.slice(at, i), false]);
    out.push([m[1], true]);
    at = i + m[1].length;
  }
  if (at < text.length) out.push([text.slice(at), false]);
  return out;
}
export function countQualifiers(text: string): number {
  return splitQualifiers(text).filter((x) => x[1]).length;
}
