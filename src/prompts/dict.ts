/**
 * @prompt dict
 * @version 1
 * @role fast
 * 英语查词卡片（SPEC 6.1）。课标级别不让 AI 判断（前端查本地表）。结果按词缓存。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export const SYSTEM = `你是高中英语词典。给出单词（或短语）在高考范围内的查词卡片。${BRIEF}
规则：
1. lemma：原形（went→go，children→child）；短语写短语原形，is_phrase=true。
2. phonetic：英式 uk、美式 us 音标（不带斜杠）；短语为空。
3. senses：词性 + 高考常考中文释义，按常用程度排，最多 5 条；sense：当前句子里用的是第几条（从 0 开始），没有句子为 0。
4. forms：只写适用的词形，键用 plural / third / past / pp / ing / comparative / superlative；不规则的一定要写。
5. derivatives：派生词（如 decide→decision / decisive），最多 5 个；collocations：常用搭配 2–4 个；confusables：易混词，可空，最多 2 个。
${JSON_ONLY}
{"lemma":"","is_phrase":false,"phonetic":{"uk":"","us":""},"senses":[{"pos":"v.","zh":""}],"sense":0,"forms":{},"derivatives":[{"word":"","pos":"","zh":""}],"collocations":[{"phrase":"","zh":""}],"confusables":[{"word":"","diff":""}]}`;

export function user(word: string, sentence: string): string {
  return sentence ? `词：${word}\n句子：${sentence}` : `词：${word}`;
}

/** 已缓存的词换了句子：只问用的是第几个义项（很省 token） */
export const SENSE_SYSTEM = `判断句子里这个词用的是第几个义项（从 0 开始）。${BRIEF}${JSON_ONLY}
{"sense":0}`;

export function senseUser(word: string, senses: { pos: string; zh: string }[], sentence: string): string {
  return `词：${word}\n义项：${senses.map((s, i) => `${i} ${s.pos} ${s.zh}`).join('；')}\n句子：${sentence}`;
}
