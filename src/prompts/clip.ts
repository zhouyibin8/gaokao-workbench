/**
 * @prompt clip
 * @version 1
 * @role writing（有图时 vision）
 * 随手摘录：把学生选的一段文字 / 一条批注 / 一张截图按她要的方式压成笔记。一定不能啰嗦。
 * 另有 TIDY：把 Note 末尾「待整理摘录」并进正文。
 */
import { BRIEF } from './common';
export const VERSION = 1;

export type ClipMode = '原样' | '一句话' | '知识点' | '转文字';

const SHAPE: Record<Exclude<ClipMode, '原样'>, string> = {
  一句话: '压成一句话（≤40 字），只留能直接记住的结论或方法。',
  知识点: '写成 2–4 条要点，每条一行、以「- 」开头、≤30 字；第一条前可以加一个 **加粗的小标题**（≤10 字）。',
  转文字: '把图里的文字、公式照原样转成 Markdown（公式用 $...$），不改写、不总结。',
};

export function system(mode: Exclude<ClipMode, '原样'>, subject: string): string {
  return `你在帮一个高二学生（${subject || '各科'}）把学习中看到的一小段内容存进笔记。${BRIEF}
${SHAPE[mode]}
- 学生写了「要求」就按要求来，要求优先。
- 只用给出的内容，不补充、不举新例子、不加"注意""总之"之类的话；公式用 $...$，化学式用 $\\ce{...}$。
- 不写标题行（#），不写出处，直接输出笔记正文。`;
}

export function user(text: string, req: string, hasImage: boolean): string {
  return [hasImage ? '【截图】见上图' : '', text.trim() ? `【内容】\n${text.trim()}` : '', req.trim() ? `【要求】${req.trim()}` : ''].filter(Boolean).join('\n');
}

export const TIDY = `下面是学生的一篇笔记。末尾「## 📥 待整理摘录」下面是平时随手存进来的零碎摘录。${BRIEF}
把这些摘录并进正文：
- 去重（和正文或彼此重复的只留一条）；按内容归到正文已有的小标题下，没有合适的就新建 ## 小标题；把口语理顺、压短，一条一行。
- 正文原有内容一字不改，只往里加。
- 图片行 ![](img:...) 和出处链接 [📎 ...](#/...) 必须原样保留，跟在它说明的那条内容后面。
- 删掉「## 📥 待整理摘录」这个标题。
只输出整理后的完整笔记 Markdown。`;
