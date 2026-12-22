/**
 * @prompt essay-grade
 * @version 3  （v3：读后续写带原文和段首句，加情节衔接、伏笔呼应、动作与情绪描写、语言四个维度）
 * @role writing
 * 作文逐句批改 + 评分（SPEC 7.3、7.4）。前端已经切好句并编号；字数和扣分由前端算。
 */
import { BRIEF, JSON_ONLY } from './common';
import rubrics from '../../data/essay-rubrics.json';
export const VERSION = 3;

/** 读后续写的专项维度（每项 1–5 分，只作诊断，总分仍按档次） */
export const CONT_DIMS: { key: string; desc: string }[] = [
  { key: '情节衔接', desc: '和原文、两句段首句接得上；第一段结尾能引出第二段段首句' },
  { key: '伏笔呼应', desc: '用上原文埋下的人物、物品、细节，结尾呼应主题' },
  { key: '动作与情绪描写', desc: '用连续动作、神态、心理和环境展示情绪，而不是直接说 happy / sad' },
  { key: '语言', desc: '词汇句式丰富准确，语法错误少' },
];

type Task = '语文作文' | '应用文' | '读后续写';
interface Dim {
  key: string;
  max: number;
  desc: string;
}
interface Band {
  name: string;
  min: number;
  max: number;
  desc: string;
}

const COMMON = `批注规则：
1. 只做逐句批注和局部修改建议，不重写全文，保留学生自己的表达风格。
2. i 是句子编号；original 必须是第 i 句里原样连续的片段（越短越好）；suggestion 是替换 original 的片段（只评论不改时为 ""）。
3. comment 一句话说明为什么。亮点句 1–3 处（type=亮点，suggestion 为 ""）。只标真正的问题，不凑数；总共最多 25 条。`;

export function system(task: Task): string {
  if (task === '语文作文') {
    const r = rubrics['语文作文'];
    const dims = (r.dims as Dim[]).map((d) => `${d.key}（${d.max} 分：${d.desc}）`).join('；');
    return `你是高考语文阅卷老师（新课标 I 卷，作文 60 分），逐句批改学生作文。${BRIEF}
${COMMON}
4. type 只能是：错别字 / 病句 / 标点 / 用词 / 表达提升 / 逻辑 / 偏题 / 亮点。错别字的 original 只写错的那个词。
评分：只给 ${dims} 三项分数；字数、错别字、标题的扣分前端会算，你不要扣。
overall：总评 2–3 句；upgrades：3 条升格建议（具体可操作）；best：全文最佳句 {i, why}。
${JSON_ONLY}
{"annotations":[{"i":0,"type":"病句","original":"","suggestion":"","comment":""}],"scores":{"内容":0,"表达":0,"发展":0},"overall":"","upgrades":["","",""],"best":{"i":0,"why":""}}`;
  }
  const r = rubrics[task];
  const bands = (r.bands as Band[]).map((b) => `${b.name} ${b.min}–${b.max}：${b.desc}`).join('\n');
  return `你是高考英语阅卷老师（新课标 I 卷${task}，满分 ${r.max} 分，约 ${r.targetLength} 词），逐句批改学生作文。${BRIEF}
${COMMON}
4. type 只能是：错别字（拼写错误）/ 病句（语法错误）/ 标点 / 用词 / 表达提升 / 逻辑 / 偏题 / 亮点。
5. 语法错误（病句）要写 grammar：时态 / 主谓一致 / 冠词 / 介词 / 非谓语 / 从句 / 单复数 / 词性 / 句子结构 / 其他。
comment 用中文。按档次评分：
${bands}
score：总分；band：档次名；overall：总评 2–3 句（中文）；upgrades：3 条升格建议；best：全文最佳句 {i, why}。
${task === '读后续写' ? `读后续写另外要做：
- 对照【阅读原文】和【段首句】看衔接：第一段要顺着原文结尾和第一句段首句写，结尾要能自然引出第二句段首句；第二段要顺着第二句段首句，回扣原文主题。衔接断裂、人物性格或称谓前后不一致的句子用 type=逻辑 标出。
- 找原文埋下的伏笔（人物、物品、细节）有没有用上；结尾有没有呼应主题。
- 动作与情绪描写：直接说情绪（He was very happy.）的句子用 type=表达提升 标出，suggestion 改成动作、神态、心理或环境描写。
- dims：${CONT_DIMS.map((d) => `${d.key}（${d.desc}）`).join('；')}，每项 1–5 分，dimNotes 每项一句话（中文，具体到句子）。
` : ''}${JSON_ONLY}
{"annotations":[{"i":0,"type":"病句","grammar":"时态","original":"","suggestion":"","comment":""}],"score":0,"band":"","overall":"","upgrades":["","",""],"best":{"i":0,"why":""}${task === '读后续写' ? `,"dims":{${CONT_DIMS.map((d) => `"${d.key}":0`).join(',')}},"dimNotes":{${CONT_DIMS.map((d) => `"${d.key}":""`).join(',')}}` : ''}}`;
}

export function user(promptText: string, title: string, numbered: string, teacher = '', cont?: { passage?: string; openers?: string[] }): string {
  const t = teacher.trim() ? `【这位老师的打分偏好（近几篇，老师分数和 AI 估分的差、AI 没看准的地方）】\n${teacher.trim()}\n参考这些偏好校准评分和批注重点，但仍按评分标准，不照搬。\n` : '';
  const c = cont
    ? `【阅读原文】\n${cont.passage?.trim() || '（没有提供）'}\n【段首句】\n${(cont.openers || []).map((o, i) => `Paragraph ${i + 1}: ${o.trim() || '（没有提供）'}`).join('\n') || '（没有提供）'}\n`
    : '';
  return `${t}【题目】\n${promptText.trim() || '（无）'}\n${c}【标题】${title.trim() || '（无标题）'}\n【正文（已编号）】\n${numbered}`;
}
