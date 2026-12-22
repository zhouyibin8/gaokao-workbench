/**
 * 截图 Note 整理成 Markdown：把 AI 的结果放回 Note。
 * - 截图换成整理好的文字，后面留一个「📷 原截图」链接（#orig:图片id），原图还在，一点就能看；
 * - AI 标出的 [图1]… 换成从截图里裁出来的图；
 * - Note 的标题是第一行「# 」，整理出来的 # 一律降成 ##。
 */

export const origLink = (id: string) => `[📷 原截图](#orig:${id})`;
const ORIG_RE = /\]\(#orig:([\w-]+)\)/g;
export function origImages(md: string): string[] {
  return [...md.matchAll(ORIG_RE)].map((m) => m[1]);
}

/** AI 输出的排版收拾一下：# 降级、去掉代码块包裹、多余空行 */
export function tidyNoteMd(md: string): string {
  return md
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i, '$1')
    .replace(/\r\n/g, '\n')
    .replace(/^#\s+/gm, '## ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 把 [图1]、[图2]… 换成裁好的图片。figs[i] 对应「图 i+1」。
 * 正文里没写到的图接在最后，不会丢。
 */
export function placeFigures(md: string, figs: { id: string; caption: string }[]): string {
  const used = new Set<number>();
  let out = md.replace(/\[图\s*(\d+)\]/g, (whole, n) => {
    const i = Number(n) - 1;
    const f = figs[i];
    if (!f) return whole;
    used.add(i);
    return `\n\n![${f.caption || `图${i + 1}`}](img:${f.id})\n\n`;
  });
  const rest = figs.map((f, i) => ({ f, i })).filter(({ i }) => !used.has(i));
  if (rest.length) out += '\n\n' + rest.map(({ f, i }) => `![${f.caption || `图${i + 1}`}](img:${f.id})`).join('\n\n');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export type TidyMode = 'replace' | 'below';

/** 在 Note 里把这张截图换成文字（replace），或者把文字放在截图下面（below） */
export function applyTidy(md: string, imgId: string, text: string, mode: TidyMode): string {
  const re = new RegExp(`!\\[[^\\]]*\\]\\(img:${imgId.replace(/[-]/g, '\\-')}\\)`);
  const m = re.exec(md);
  if (!m) return md;
  const block = mode === 'replace' ? `${text}\n\n${origLink(imgId)}` : `${m[0]}\n\n${text}`;
  const before = md.slice(0, m.index).replace(/\n*$/, '');
  const after = md.slice(m.index + m[0].length).replace(/^\n*/, '');
  return `${before ? before + '\n\n' : ''}${block}${after ? '\n\n' + after : '\n'}`;
}

/** ==重点== 里的字（复习时「遮住重点」会盖住它们） */
export function highlightTexts(md: string): string[] {
  return [...new Set([...md.matchAll(/==([^\n]+?)==/g)].map((m) => m[1].trim()).filter(Boolean))];
}

/** 整理出来的第一行如果就是 Note 的标题（## 渗透作用），去掉，不重复 */
export function dropTitle(text: string, title: string): string {
  const norm = (x: string) => x.replace(/[\s*=#:：]/g, '');
  const m = /^#{1,3}\s+(.+)\n*/.exec(text);
  return m && norm(m[1]) === norm(title) ? text.slice(m[0].length).trim() : text;
}
