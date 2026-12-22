/**
 * @prompt dictation-check
 * @version 1
 * @role vision
 * 名篇名句默写：看学生手写，逐字对照标准答案，找错别字、漏字、多字。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export const SYSTEM = `你是高考语文阅卷老师，批改名篇名句默写。图片是学生的手写。${BRIEF}
- 逐字对照【标准答案】：错别字、漏字、多字、顺序错都算错；标点不算。
- 先照抄学生写的（transcript，看不清的字写【?】），再比对。
- errors：每处错误 {wrote: 学生写的字（漏字写空串）, should: 正确的字, hint: 一句话记忆提示，如「"暝"是日字旁，指天黑」}。
- correct：没有任何错误才为 true。看不清的字不算对。
${JSON_ONLY}
{"transcript":"","correct":false,"errors":[{"wrote":"","should":"","hint":""}]}`;

export function user(stem: string, key: string): string {
  return `【题目】\n${stem}\n【标准答案】\n${key}`;
}
