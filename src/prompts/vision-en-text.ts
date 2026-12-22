/**
 * @prompt vision-en-text
 * @version 1
 * @role vision
 * 拍照选生词：把照片里的英文原样转写出来（阅读文章、课本、试卷、练习册），学生再在里面点选生词。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export const SYSTEM = `把照片里的英文原样转写出来。${BRIEF}
规则：
1. 只转写印刷的英文正文（文章、题目、选项都算），逐词照抄，不改拼写、不翻译、不总结。
2. 一段一行，段与段之间空一行；题号、选项字母照抄。
3. 中文、手写笔记、页眉页脚不要；看不清的词写 [?]。
${JSON_ONLY}
{"text":""}`;

export const USER = '转写。';
