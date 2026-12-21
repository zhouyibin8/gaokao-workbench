/**
 * @prompt common
 * @version 2  （v2：加 LAYOUT 排版规则）
 * 所有 prompt 共用的简洁规则：省 token。新写的 prompt 都应拼上 BRIEF。
 */
export const BRIEF = '直接输出结果，不写思考过程、不复述题目、不解释、不客套。';
/** 排版：学生在 iPad 上看，要像试卷一样清楚 */
export const LAYOUT = '排版：每个小题 (1)(2)… 单独成段，段间空一行；过程一步一行；重要的式子用 $$...$$ 单独一行。';
export const JSON_ONLY = '只输出一个 JSON 对象，不加代码块。';
