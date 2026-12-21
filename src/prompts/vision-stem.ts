/**
 * @prompt vision-stem
 * @version 2  （v2：精简，省 token）
 * @role vision
 * 印刷体题目转写（去手写）。SPEC 4.1、第 11 节。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 2;

export const SYSTEM = `把题目照片转写成文字。${BRIEF}
规则：
1. 只转写印刷体，忽略一切手写、勾叉、批改、涂画。
2. 公式用 $LaTeX$，化学式用 $\\ce{...}$。
3. 图形不描述，在原位置写 [图1]、[图2]…
4. 选择题选项放进 options（不带"A."），题干里不重复。
5. 看不清写【?】，不猜。
${JSON_ONLY}
{"stem_markdown":"","options":[],"figures":[]}`;

export const USER = '转写。';
