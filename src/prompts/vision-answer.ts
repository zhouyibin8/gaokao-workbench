/**
 * @prompt vision-answer
 * @version 3  （v3：排版规则 LAYOUT）
 * @role vision
 * 答案转写：答案页照片或手写板。
 */
import { BRIEF, JSON_ONLY, LAYOUT } from './common';
export const VERSION = 3;

export const SYSTEM = `转写图里这道题的答案。${BRIEF}
公式 $LaTeX$，化学式 $\\ce{...}$；看不清写【?】。${LAYOUT}
answer 写最终答案（选择题只写字母，如 "AC"）；markdown 写解析原文，没有为 ""。
${JSON_ONLY}
{"answer":"","markdown":""}`;

export const USER = '转写。';
