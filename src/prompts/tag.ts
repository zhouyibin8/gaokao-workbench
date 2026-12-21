/**
 * @prompt tag
 * @version 1
 * @role fast
 * 自动标注：对应网课的哪节课 / 题型 / 模型，题型，难度。SPEC 4.1 第 6 步。
 * 候选列表放在 system 里，同一科目的前缀不变，DeepSeek 会自动缓存，重复调用很便宜。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export function system(subject: string, nodeLines: string, typeLines: string): string {
  return `给${subject}题目标注。${BRIEF}
nodes：从「课程」里选最相关的 1–2 个编号（选最细的一层）。type：从「题型」里选 1 个编号。difficulty：1–5（5 最难）。
${JSON_ONLY}
{"nodes":[0],"type":0,"difficulty":3}
课程：
${nodeLines}
题型：
${typeLines}`;
}
