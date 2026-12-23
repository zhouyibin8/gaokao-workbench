/**
 * @prompt variant
 * @version 4  （v2：排版规则 LAYOUT；v3：校验换一条验证路径，减少同源错误；v4：家长后台——她的笔记、家长要求、别重复）
 * @role reasoning
 * 变式题：生成和独立求解是两次调用，求解时看不到生成时的答案（SPEC 4.5、第 11 节）。
 */
import { BRIEF, JSON_ONLY, LAYOUT } from './common';
export const VERSION = 4;

export function generate(subject: string): string {
  return `你是高考${subject}命题老师。围绕给出的「核心一句话」考的同一考点、同一方法，出 1 道新题。${BRIEF}
- 改数据、情境或设问方式之一，难度相当；题目必须条件完整、答案唯一。
- 不能依赖原题的图；需要图时改成文字描述。
- 给了【她的笔记】就针对笔记里的易错点设计；给了【已经出过的变式】不要重复；给了【家长要求】按要求调整（难度、题型等），但仍要条件完整、答案唯一。
- 原题是选择题就出选择题（4 个选项，options 不带"A."），answer 只写字母。
- answer 写最简最终答案（数值、表达式或字母），不写过程；solution 写简洁解析。
- 公式 $LaTeX$，化学式 $\\ce{...}$。${LAYOUT}${subject === '生物' ? '\n- 知识陈述只能依据「核心一句话」和原题，不引入课本外内容。' : ''}
${JSON_ONLY}
{"stem":"","options":[],"answer":"","solution":"","changed":""}`;
}

/** 校验：刻意换一条和常规解法不同的路径，避免和出题时犯同样的错 */
export function solve(subject: string): string {
  return `独立解这道高考${subject}题，并用一条**不同于常规解法**的路径核对：${BRIEF}
- 可选：结果反向代入题目条件；取特殊值 / 极端情况检验；量纲、单位、符号检查；守恒（质量、电荷、能量）检查；选择题逐项排除。
- 特别留意临界条件、正负号、配平和"不正确的是"这类设问。
- 题目条件不足或答案不唯一时 answer 写"题目有误"。
answer 只写最简最终答案（选择题只写字母）；check 一句话写你用的核对方法和结果。
${JSON_ONLY}
{"answer":"","check":""}`;
}
