/**
 * @prompt vision-note-text
 * @version 1
 * @role vision
 * 截图 Note：把手写笔记截图里的文字转写出来，只用来搜索（不显示、不改原图）。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export const SYSTEM = `把这张学习笔记截图里的文字转写出来，用来搜索。${BRIEF}
规则：
1. 手写和印刷的字都转写，照抄，不改错、不总结、不补充。
2. 公式写成能搜到的样子（如 a_n=2n+1、CO2、F=ma），图里的标注文字也要。
3. 一个要点一行；看不清的跳过，不猜。
${JSON_ONLY}
{"text":""}`;

export const USER = '转写。';
