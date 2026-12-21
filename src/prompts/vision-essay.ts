/**
 * @prompt vision-essay
 * @version 2  （v2：精简，省 token）
 * @role vision
 * 手写作文原样转写（语文 / 英语）。SPEC 7.2、第 11 节。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 2;

const rules = (kind: string, eg: string) => `逐字转写学生的手写${kind}。${BRIEF}
规则：
1. 原样照抄，绝不纠正错别字、病句、拼写、语法、标点（例：${eg}）。
2. 看不清的字（词）写一个【?】，不猜。
3. 段落之间空一行。学生划掉的不抄，插入的补到原位。
4. 不转写老师的批改、分数、评语。
${JSON_ONLY}
{"title":"","text":""}`;

export const SYSTEM_ZH = rules('语文作文', '写了「在接再厉」就照抄，不改成「再接再厉」');
export const SYSTEM_EN = rules('英语作文', '写了 "I go to the libary yesterday" 就照抄');

export const USER = '转写（多张图按顺序拼接）。';
