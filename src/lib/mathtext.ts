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

/**
 * 行内分式放大：行内 \frac 默认是小号（挤在一行里看不清），改成 \dfrac 全尺寸；
 * 指数、下标里的分式（如 e^{\frac{1}{2}x}）保持小号。只影响显示，不改存储。
 */
export function roomyLatex(latex: string): string {
  let out = '';
  const stack: boolean[] = []; // 每层花括号是否在上下标里
  let pending = false; // 刚遇到 ^ 或 _，下一个记号是上下标
  for (let i = 0; i < latex.length; i++) {
    const ch = latex[i];
    if (/\s/.test(ch)) {
      out += ch;
      continue;
    }
    const inScript = pending || stack.includes(true);
    if (ch === '\\') {
      const cmd = /^\\([a-zA-Z]+|.?)/.exec(latex.slice(i))![0];
      out += cmd === '\\frac' && !inScript ? '\\dfrac' : cmd;
      i += cmd.length - 1;
      pending = false;
      continue;
    }
    if (ch === '{') stack.push(inScript);
    else if (ch === '}') stack.pop();
    pending = ch === '^' || ch === '_';
    out += ch;
  }
  return out;
}

/** Markdown 文本里所有行内公式做 roomyLatex */
export function roomyMarkdown(text: string): string {
  return joinMath(
    splitMath(text).map((s) =>
      s.type === 'math'
        ? s.display
          ? s
          : { ...s, value: roomyLatex(s.value) }
        : // 填空横线「______」会被 Markdown 当成加粗 / 斜体吃掉：转义成字面的下划线
          { ...s, value: s.value.replace(/_{3,}/g, (u) => '\\_'.repeat(u.length)) },
    ),
  );
}


/** Normalize math delimiters returned by OCR and unwrap an outer Markdown fence. */
export function tidyNoteTranscript(text: string): string {
  return tidyMarkdown(text.trim()
    .replace(/^(?:\x60{3}|~{3})(?:markdown|md|latex)?[ \t]*\r?\n([\s\S]*?)\r?\n(?:\x60{3}|~{3})$/i, '$1')
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, value: string) => '$$' + value + '$$')
    .replace(/\\\(([^\n]+?)\\\)/g, (_, value: string) => '$' + value + '$'));
}
