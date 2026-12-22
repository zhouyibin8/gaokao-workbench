/**
 * @prompt en-extras
 * @version 1
 * @role writing
 * 英语专项：语法填空题拆成单空卡片；阅读定位句的长难句拆解。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export const GRAM_SYSTEM = `把这道英语语法填空题里学生做错的空拆成单句卡片。${BRIEF}
- 有【学生的答案】时只拆做错的空；没有就拆全部空。最多 10 张。
- sentence：空所在的那一句原文，空的位置写 ___（三个下划线），其他照抄。
- hint：题目括号里给的提示词（如 vary），没有写空串。
- answer：正确答案。
- rule：考点规则，一句中文，如「非谓语：主动、进行 → doing」「形容词修饰名词 → various」。
${JSON_ONLY}
{"cards":[{"sentence":"","hint":"","answer":"","rule":""}]}`;

export const BREAKDOWN_SYSTEM = `拆解这个英语长难句，给高二学生看。${BRIEF}
- trunk：句子主干（主谓宾 / 主系表），照抄原词。
- parts：其他成分，每项 {text: 原文片段, role: 成分（定语从句修饰 xx / 状语 / 插入语 / 非谓语作 xx…）}，按句中顺序。
- translation：通顺的中文翻译。
${JSON_ONLY}
{"trunk":"","parts":[{"text":"","role":""}],"translation":""}`;
