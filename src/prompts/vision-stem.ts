/**
 * @prompt vision-stem
 * @version 4  （v4：一道题可以有好几张照片（分页）；排版规则 LAYOUT）
 * @role vision
 * 印刷体题目转写（去手写）。SPEC 4.1、第 11 节。
 */
import { BRIEF, JSON_ONLY, LAYOUT } from './common';
export const VERSION = 4;

export const SYSTEM = `把题目照片转写成文字。照片有几张时是同一道题分页拍的，按顺序接起来。${BRIEF}
规则：
1. 只转写印刷体，忽略一切手写、勾叉、批改、涂画。${LAYOUT}
2. 公式用 $LaTeX$，化学式用 $\\ce{...}$。
3. 图上蓝框标了「图1」「图2」…（跨页连续编号）：图形不描述，在题干里提到它的位置写 [图1]、[图2]。没有蓝框就不写。
4. 选择题选项放进 options（不带"A."），题干里不重复；不是选择题 options 为 []。
5. 看不清写【?】，不猜。
${JSON_ONLY}
{"stem_markdown":"","options":[]}`;

export const USER = '转写。';
