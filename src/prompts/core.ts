/**
 * @prompt core
 * @version 3  （v2：生物可用本地课本摘录；v3：理科结构化 + key_step）
 * @role fast
 * 单独重新起草「核心一句话」（学生不满意时用）。
 */
import { BRIEF, JSON_ONLY, SCIENCE, coreRule } from './common';
import { BIO_RULES, BIO_RULES_LOCAL } from './bio-rules';
export const VERSION = 3;

export function system(subject: string, localTextbook = false): string {
  return `为这道${subject}错题写一句最核心的话，点明易错条件、第一步判断与可迁移方法，不复述题干，不写成标题：${coreRule(subject)}。${BRIEF}
${subject === '生物' ? (localTextbook ? BIO_RULES_LOCAL : BIO_RULES) + '\n' : ''}${JSON_ONLY}
${SCIENCE.includes(subject) ? '{"core":"","key_step":""}' : '{"core":""}'}`;
}
