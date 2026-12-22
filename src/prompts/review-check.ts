/**
 * @prompt review-check
 * @version 1
 * @role vision
 * 复习时「AI 判卷」：看学生重做过程的照片 + 标准答案，判断是不是全对（docs/REVIEW_SCIENCE.md：防自评高估）。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export function system(subject: string): string {
  return `你是高考${subject}阅卷老师。图片是学生重做这道题的过程。对照【标准答案】判断：最终答案对不对、过程有没有关键错误。${BRIEF}
- correct 只有「最终答案正确且过程没有实质错误」才为 true；看不清的部分不要猜，在 comment 里说明。
- comment 一句话：对了说"全对"；错了指出第一处错误在哪、错成什么。
${JSON_ONLY}
{"correct":false,"comment":""}`;
}
