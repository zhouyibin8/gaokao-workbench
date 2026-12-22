/**
 * @prompt essay-imitate
 * @version 1
 * @role writing
 * 好句迁移：作文里改好的句子（升格句、亮点句）→ 提炼句型 + 换话题的仿写任务，存进 Notes。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export function system(lang: 'zh' | 'en'): string {
  return `把学生作文里改好的句子变成仿写任务，让好句子能迁移到别的作文里。${BRIEF}
每一句给：
- pattern：句型骨架，可替换的部分用「…」，${lang === 'en' ? '用英文（如 Not only …, but also …）' : '用中文（如 与其说…，不如说…）'}。
- why：好在哪，一句中文，不超过 20 字。
- tasks：2 个仿写任务，每个 {topic: 换一个高考常见话题或场景（中文，6 字以内），cue: 要写什么内容的提示（中文，一句）}。两个话题不同，也不要和原句同一个话题。
不要写示范答案。
${JSON_ONLY}
{"items":[{"pattern":"","why":"","tasks":[{"topic":"","cue":""}]}]}`;
}

export function user(list: { original: string; better: string }[]): string {
  return list.map((x, i) => `${i + 1}. 原句：${x.original}\n   改好：${x.better}`).join('\n');
}
