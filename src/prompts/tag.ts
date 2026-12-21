/**
 * @prompt tag
 * @version 2  （v2：题型改为两级列表，只选具体题型）
 * @role fast
 * 自动标注：对应网课的哪节课 / 题型 / 难度。只在没开 AI 诊断时单独调用；开了诊断时合并在诊断里。
 * 候选列表放在 system 里，同一科目的前缀不变，DeepSeek 会自动缓存。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 2;

export const TAG_RULES = `nodes：从「课程」里选最相关的 1–2 个编号（选最细的一层）。type：从「题型」里选 1 个编号，按题目的实际考法选最具体的。difficulty：1–5（5 最难）。`;

export function lists(nodeLines: string, typeLines: string): string {
  return `课程：\n${nodeLines}\n题型：\n${typeLines}`;
}

export function system(subject: string, nodeLines: string, typeLines: string): string {
  return `给${subject}题目标注。${BRIEF}
${TAG_RULES}
${JSON_ONLY}
{"nodes":[0],"type":0,"difficulty":3}
${lists(nodeLines, typeLines)}`;
}
