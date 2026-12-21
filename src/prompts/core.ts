/**
 * @prompt core
 * @version 1
 * @role fast
 * 单独重新起草「核心一句话」（学生不满意时用）。
 */
import { BRIEF, JSON_ONLY } from './common';
import { BIO_RULES } from './bio-rules';
export const VERSION = 1;

export function system(subject: string): string {
  return `为这道${subject}错题写一句最核心的话（≤40 字），以后复习和出变式题只看这句：可直接记住的结论或方法，不写题目细节。${BRIEF}
${subject === '生物' ? BIO_RULES + '\n' : ''}${JSON_ONLY}
{"core":""}`;
}
