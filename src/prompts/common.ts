/**
 * @prompt common
 * @version 3  （v2：加 LAYOUT 排版规则；v3：CORE_RULE 理科结构化核心句）
 * 所有 prompt 共用的简洁规则：省 token。新写的 prompt 都应拼上 BRIEF。
 */
export const BRIEF = '直接输出结果，不写思考过程、不复述题目、不解释、不客套。';
/** 排版：学生在 iPad 上看，要像试卷一样清楚 */
export const LAYOUT = '排版：每个小题 (1)(2)… 单独成段，段间空一行；过程一步一行；重要的式子用 $$...$$ 单独一行。';
export const JSON_ONLY = '只输出一个 JSON 对象，不加代码块。';

export const SCIENCE = ['数学', '物理', '化学'];
/**
 * 核心一句话的写法。理科用结构化句式，避免「要认真审题」这类正确的废话；
 * 计算大题可以另附一条「关键第一步」（key_step，选填）。
 */
export function coreRule(subject: string): string {
  if (SCIENCE.includes(subject))
    return '≤40 字，按「遇到【题目特征】，先【第一步动作】，别漏【易错条件】」写，三处都要具体到本类题（不写"认真审题""注意计算"这类空话）。计算大题另给 key_step：最关键的第一步式子或动作（≤30 字），其他题 key_step 为 ""';
  return '≤40 字，可直接记住的结论或方法，不写题目细节';
}
