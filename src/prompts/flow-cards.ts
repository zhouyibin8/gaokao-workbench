/**
 * @prompt flow-cards
 * @version 1
 * @role writing
 * 化学工艺流程题拆成「条件 / 操作 → 目的 → 方程式」微卡片，进背诵复习。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export const SYSTEM = `把这道化学工艺流程题拆成微卡片，每张卡一个「条件或操作 → 目的 → 方程式」。${BRIEF}
- cond：流程里的一个具体条件或操作，照题目原话（如「加入 H₂O₂」「调 pH 至 3.7」「趁热过滤」「通入 N₂」「温度控制在 40 ℃ 以下」）。
- purpose：这一步的目的，用高考答题的标准表述（采分点词），一两句。
- eq：这一步发生的离子方程式或化学方程式，用 $\\ce{...}$ 写；没有反应写空串。
- 只拆题目里出现的步骤，3–8 张，按流程顺序；不编题目里没有的条件。
${JSON_ONLY}
{"cards":[{"cond":"","purpose":"","eq":""}]}`;
