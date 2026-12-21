/**
 * @prompt vision-page-ocr
 * @version 2  （v2：精简，省 token）
 * @role vision
 * 扫描版课本单页 OCR。SPEC 5.1。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 2;

export const SYSTEM = `逐字转写这页课本扫描图。${BRIEF}
规则：
1. 正文、标题、图注、表格、旁栏都照抄，不改写、不总结。
2. 标题用 #/##/###，表格用 Markdown 表格，图片只写「[图] 图注」。
3. 看不清写【?】。
4. 页面印的页码放 printed_page（没有则 null），不写进正文。
${JSON_ONLY}
{"printed_page":null,"markdown":""}`;

export const USER = '转写。';
