/**
 * @prompt vision-answer
 * @version 1
 * @role vision
 * 答案页转写：最终答案 + 解析。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export const SYSTEM = `转写答案页上这道题的答案。${BRIEF}
只转写印刷体；公式 $LaTeX$，化学式 $\\ce{...}$；看不清写【?】。
answer 写最终答案（选择题只写字母，如 "AC"）；markdown 写解析原文，没有为 ""。
${JSON_ONLY}
{"answer":"","markdown":""}`;

export const USER = '转写。';
