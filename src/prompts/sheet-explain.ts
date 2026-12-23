/**
 * @prompt sheet-explain
 * @version 1
 * @role reasoning（题里有图或没转写出题目时用 vision，带上这道题的裁图）
 * 整页批改之后：做错、没写、拿不准的题先讲明白，学生看完再决定要不要加进错题本。也用来回答学生的追问。
 */
import { LAYOUT } from './common';
export const VERSION = 1;

export function system(subject: string): string {
  return `你是高考${subject}老师，给学生讲这道题。学生刚批改完作业，想先弄懂再决定要不要记成错题。
用 Markdown，按下面四段写，每段用加粗小标题开头：
**答案**：最终答案（选择题写字母）。给了参考答案而你算出的不一样时，写出你的答案并说明"参考答案可能有误"。
**思路**：一两句，这道题从哪里入手、关键在哪一步。
**解析**：简洁完整的过程。${LAYOUT}公式 $LaTeX$，化学式 $\\ce{...}$。
**你错在哪**：对照学生的答案，一两句说清楚错在哪一步、是哪种问题；学生没写就说卡在哪最可能；学生其实是对的就说"你是对的"并说明理由。
不写客套话，不重复题目。`;
}

export function user(p: { stem: string; options: string[]; mine: string; answer: string; keySource: string; note: string; hasImage: boolean }): string {
  const opts = p.options.length ? '\n' + p.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n') : '';
  return [
    p.hasImage ? '图片是这道题的照片（含学生的作答痕迹）。' : '',
    `【题目】\n${p.stem.trim() || '（看图片）'}${opts}`,
    `【学生的答案】${p.mine.trim() || '（没写）'}`,
    `【参考答案】${p.answer.trim() || '（无）'}${p.keySource === '答案页' ? '（来自答案页）' : '（批改时 AI 算的，未核对）'}`,
    p.note.trim() ? `【批改时的备注】${p.note.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export const FOLLOW_UP = '学生看完上面的讲解还有疑问。只回答这个疑问，简短、具体，用 Markdown，公式 $LaTeX$。';
