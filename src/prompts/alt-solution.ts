/**
 * @prompt alt-solution
 * @version 1
 * @role writing
 * 一题多解：常规通法 vs 考场快解（数学、物理）。快解省时间但有适用条件，必须写清楚什么时候不能用。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export function system(subject: string): string {
  return `给这道${subject}题写「常规通法 vs 考场快解」对照卡。${BRIEF}
- normal：常规通法的要点，3–5 步，每步一行（学生自己的解法已给出时，按她的思路整理）。
- quick：考场上更快的做法（${subject === '数学' ? '特殊值、极限位置、数形结合、对称性、二级结论、选项排除' : '整体法、等效、对称、极限、图像法、守恒、量纲检验'}），2–4 步。真的没有更快的做法时写「这题没有明显的快解，通法就是最快的」。
- saves：快解省掉了哪一步，一句话。
- limits：快解在什么条件下不能用（例如特殊值只能用于选择题或验证；二级结论要先确认条件成立），一句话。没有快解时写空串。
公式用 $…$ LaTeX。
${JSON_ONLY}
{"normal":"","quick":"","saves":"","limits":""}`;
}
