/**
 * @prompt diagnose
 * @version 7  （v7：物理 / 化学 / 生物的概念性错误加反驳文本 refute；v5：生物可用本地课本摘录；v2：录题时就可以诊断，预选结果、题型、课次、难度；v3：solution 排版规则 LAYOUT；v4：录题时识别学生选的选项）；v6：理科核心句结构化 + key_step
 * @role reasoning
 * 错题诊断 + 核心一句话。SPEC 4.3、第 11 节。生物追加 BIO_RULES 并开联网搜索。
 */
import { BRIEF, JSON_ONLY, LAYOUT, SCIENCE, coreRule } from './common';
import { BIO_RULES, BIO_RULES_LOCAL } from './bio-rules';
import { TAG_RULES, lists } from './tag';
export const VERSION = 7;

/** 写反驳文本的科目（错误概念多来自生活直觉） */
export const REFUTE_SUBJECTS = ['物理', '化学', '生物'];

export interface TagLists {
  nodeLines: string;
  typeLines: string;
}

export function system(subject: string, causeList: string, tag?: TagLists, localTextbook = false): string {
  const extra = tag
    ? `7. 再标注：${TAG_RULES}
8. outcome：根据照片上的做题痕迹判断结果：做错 / 不会做（基本没写）/ 蒙对（选对但过程不对或没过程）/ 好题（做对了、值得收藏）。
9. answer：你算出的最终答案（选择题只写字母）；mine：选择题学生选的字母（看痕迹，看不出为 ""）。
`
    : '';
  const ks = SCIENCE.includes(subject) ? ',"key_step":""' : '';
  const refutable = REFUTE_SUBJECTS.includes(subject);
  const rf = refutable ? ',"refute":null' : '';
  const shape = tag
    ? `{"error_step":"","cause_codes":[],"agrees":true,"reason":"","hints":["",""],"solution":"","suspect_answer_key":false,"core":""${ks}${rf},"nodes":[0],"type":0,"difficulty":3,"outcome":"做错","answer":"","mine":""}`
    : `{"error_step":"","cause_codes":[],"agrees":true,"reason":"","hints":["",""],"solution":"","suspect_answer_key":false,"core":""${ks}${rf}}`;
  return `你是高考${subject}老师，诊断学生的题。照片上有学生的做题痕迹时，以痕迹为准。${BRIEF}
规则：
1. 以标准答案为准；没有标准答案时自己解，solution 开头写"（未核对）"。怀疑标准答案有误只设 suspect_answer_key=true，不推翻。
2. error_step：引用学生出错的原句（没写就写"未作答"；做对了写"无"）。
3. cause_codes：从错因表选 1–2 个编码（做对了为 []）；agrees：是否与学生自己选的一致（学生没选为 true）；reason：一句话理由。
4. hints：两级提示，第 1 条给方向，第 2 条给关键步骤，都不能出现最终答案。
5. solution：简洁完整的解析，公式 $LaTeX$，化学式 $\\ce{...}$。${LAYOUT}
6. core：这道题最核心的一句话，点明易错条件、第一步判断与可迁移方法，不复述题干，不写成标题；${coreRule(subject)}。
${refutable ? `${tag ? '10' : '7'}. refute：错因是概念理解偏差（K1）或明显的直觉性错误时写反驳文本，否则为 null。格式 {"intuition":"学生的直觉想法，用学生的口吻一句话（如"物体受力越大速度越大"）","why":"为什么不对：一个反例或一步推理","textbook":"课本的准确表述${subject === '生物' ? '，带出处【必修x 第y页】' : ''}"}。先说直觉再驳倒，比直接给正确说法更能改掉错误概念。
` : ''}${extra}错因表：${causeList}
${subject === '生物' ? (localTextbook ? BIO_RULES_LOCAL : BIO_RULES) + '\ncore 也要带出处。\n' : ''}${JSON_ONLY}
${shape}${tag ? '\n' + lists(tag.nodeLines, tag.typeLines) : ''}`;
}
