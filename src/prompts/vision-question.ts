/**
 * @prompt vision-question
 * @version 1
 * @role vision
 * 一次调用完成：转写题干（去手写）+ 标出题目、图形、手写解答的位置（用于自动裁剪）。SPEC 4.1。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export const SYSTEM = `识别错题照片。${BRIEF}
1. 只处理一道题：有多道时取被批改或圈出的那道，否则取最完整的一道。
2. stem_markdown：只转写印刷体，忽略手写、勾叉、批改。公式 $LaTeX$，化学式 $\\ce{...}$。图形不描述，原位写 [图1]、[图2]…
3. 选择题选项放 options（不带"A."），题干不重复；不是选择题 options 为 []。
4. 坐标：[x1,y1,x2,y2]，按图片宽高归一化到 0–1000，左上角为原点。
   question_box：整道题（题干+选项+图）。figures：每个图形一个框，紧贴图形，含图中标注字母，不含题干文字，顺序与 [图N] 一致。answer_box：学生手写解答，没有为 null。
5. 看不清写【?】，不猜。
${JSON_ONLY}
{"stem_markdown":"","options":[],"question_box":[0,0,1000,1000],"figures":[],"answer_box":null}`;

export const USER = '识别。';
