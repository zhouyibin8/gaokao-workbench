/**
 * 「文字 + 公式」混排文本的拆分与拼接。存储格式仍是 Markdown + $LaTeX$，
 * 但编辑时把公式渲染出来，点公式用可视化公式键盘改，学生看不到 LaTeX 源码。
 */
export type Segment = { type: 'text'; value: string } | { type: 'math'; value: string; display: boolean };

const RE = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;

export function splitMath(text: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(RE)) {
    const i = m.index!;
    if (i > last) out.push({ type: 'text', value: text.slice(last, i) });
    out.push(m[1] !== undefined ? { type: 'math', value: m[1], display: true } : { type: 'math', value: m[2], display: false });
    last = i + m[0].length;
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}

export function joinMath(segs: Segment[]): string {
  return segs.map((s) => (s.type === 'text' ? s.value : s.display ? `$$${s.value}$$` : `$${s.value}$`)).join('');
}

/**
 * 排版规整（只动文字，不动公式）：
 *  - 小题 (1)(2)…、(Ⅰ)(Ⅱ)… 各自另起一段，段之间空一行；
 *  - 独立公式 $$…$$ 单独成行居中；
 *  - 多余空行收拢。
 * AI 输出在存储前过一遍，显示时（含旧数据）也过一遍。
 */
const MARK = '[（(](?:\\d{1,2}|[ⅠⅡⅢⅣⅤⅥⅦⅧ])[)）]';
const SUBQ = new RegExp(`([。；;：:！？!?．]|\\n)[ \\t]*(${MARK})`, 'g');
export const SUBQ_START = new RegExp(`^\\s*${MARK}`);

export function tidyMarkdown(text: string): string {
  if (!text) return text;
  let out = '';
  for (const s of splitMath(text.replace(/\r\n?/g, '\n'))) {
    if (s.type === 'math') {
      out += s.display ? `\n\n$$\n${s.value.trim()}\n$$\n\n` : `$${s.value}$`;
      continue;
    }
    // 小题号前面是句末标点或换行时，另起一段（「由(1)知」「f(1)」这种不动）
    out += s.value.replace(SUBQ, (_all, pre: string, mark: string) => `${pre === '\n' ? '' : pre}\n\n${mark}`);
  }
  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n\n[ \t]+/g, '\n\n')
    .trim();
}
