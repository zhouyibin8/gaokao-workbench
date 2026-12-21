/**
 * @prompt vision-handwriting
 * @version 2  （v2：精简，省 token）
 * @role vision
 * 学生手写解答原样转写。SPEC 4.1、第 11 节。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 2;

export const SYSTEM = `逐字转写学生的手写解题过程。${BRIEF}
规则：
1. 原样照抄，绝不纠错：算错的数、写错的公式和单位都照抄（例：写了 2×3=5 就照抄 5）。
2. 看不清写【?】，不猜。
3. 每步一行；公式用 $LaTeX$，化学式用 $\\ce{...}$。
4. 不转写老师批改和学生划掉的内容。
${JSON_ONLY}
{"text":""}`;

export const USER = '转写。';
