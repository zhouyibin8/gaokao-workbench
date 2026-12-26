import { describe, expect, it } from 'vitest';
import { tidyMarkdown, tidyNoteTranscript, SUBQ_START } from '../src/lib/mathtext';
import { causeForPrompt, causeName, causesAgree, customCause, parseCustomCause } from '../src/lib/causes';

it('formats OCR text as Markdown with inline and display math', () => {
  const response = '~~~markdown\n**公式** \\(a=b\\)\n\n\\[F=\\frac{a}{b}\\]\n\n1. 原文条件\n~~~';
  expect(tidyNoteTranscript(response)).toBe('**公式** $a=b$\n\n$$\nF=\\frac{a}{b}\n$$\n\n1. 原文条件');
});

describe('tidyMarkdown 排版', () => {
  it('小题 (1)(2) 各自成段', () => {
    const t = tidyMarkdown('已知 $f(x)=x^2$。(1) 求 $f(1)$；(2) 求最小值。');
    expect(t).toBe('已知 $f(x)=x^2$。\n\n(1) 求 $f(1)$；\n\n(2) 求最小值。');
  });
  it('全角括号、罗马数字、换行后的小题号也分段', () => {
    expect(tidyMarkdown('题干：（Ⅰ）证明；（Ⅱ）求值')).toBe('题干：\n\n（Ⅰ）证明；\n\n（Ⅱ）求值');
    expect(tidyMarkdown('题干\n(1) 甲\n(2) 乙')).toBe('题干\n\n(1) 甲\n\n(2) 乙');
  });
  it('「由(1)知」「f(1)」这种不拆', () => {
    expect(tidyMarkdown('由(1)知 a=1，f(2) 最大')).toBe('由(1)知 a=1，f(2) 最大');
    expect(tidyMarkdown('所以 $g(1)=2$')).toBe('所以 $g(1)=2$');
  });
  it('公式里的内容不动', () => {
    expect(tidyMarkdown('$x。(1)y$')).toBe('$x。(1)y$');
  });
  it('$$…$$ 独立公式单独成行', () => {
    expect(tidyMarkdown('得 $$a=g\\sin\\theta$$ 所以选 B')).toBe('得\n\n$$\na=g\\sin\\theta\n$$\n\n所以选 B');
  });
  it('多余空行收拢、行尾空格去掉', () => {
    expect(tidyMarkdown('a  \n\n\n\nb')).toBe('a\n\nb');
  });
  it('幂等', () => {
    const once = tidyMarkdown('设 $x>0$。(1) 解 $$x^2=4$$ (2) 求');
    expect(tidyMarkdown(once)).toBe(once);
  });
  it('SUBQ_START 识别段首小题号', () => {
    expect(SUBQ_START.test('(1) 求')).toBe(true);
    expect(SUBQ_START.test('（Ⅱ）证明')).toBe(true);
    expect(SUBQ_START.test('由(1)')).toBe(false);
  });
});

describe('自定义错因', () => {
  it('编码与解析', () => {
    const c = customCause('K', ' 没注意单位换算 ');
    expect(c).toBe('K:没注意单位换算');
    expect(parseCustomCause(c)).toEqual({ group: 'K', text: '没注意单位换算' });
    expect(causeName(c)).toBe('没注意单位换算');
    expect(causeForPrompt(c)).toBe('K类（学生自述：没注意单位换算）');
    expect(causeForPrompt('K1')).toBe('K1');
  });
  it('标准错因代码不会被当成自定义', () => {
    expect(parseCustomCause('K-B1')).toBeNull();
    expect(parseCustomCause('Z:xx')).toBeNull();
  });
  it('一致性：同一代码，或自定义与 AI 同一大类', () => {
    expect(causesAgree(['K1'], ['K1'], false)).toBe(true);
    expect(causesAgree(['K1'], ['M1'], true)).toBe(false);
    expect(causesAgree(['K2'], [customCause('K', '公式记反')], false)).toBe(true);
    expect(causesAgree([], ['K1'], true)).toBe(true);
  });
});

import { roomyLatex, roomyMarkdown } from '../src/lib/mathtext';
describe('行内分式放大', () => {
  it('行内 \\frac → \\dfrac，上下标里的不动', () => {
    expect(roomyLatex('\\frac{1}{2}+x')).toBe('\\dfrac{1}{2}+x');
    expect(roomyLatex('e^{\\frac{1}{2}x}+\\frac{a}{b}')).toBe('e^{\\frac{1}{2}x}+\\dfrac{a}{b}');
    expect(roomyLatex('x_\\frac12')).toBe('x_\\frac12');
    expect(roomyLatex('\\dfrac{1}{2}\\tfrac{1}{3}')).toBe('\\dfrac{1}{2}\\tfrac{1}{3}');
    expect(roomyLatex('\\sqrt{\\frac{a}{b}}')).toBe('\\sqrt{\\dfrac{a}{b}}');
  });
  it('Markdown 里只改行内公式', () => {
    expect(roomyMarkdown('设 $\\frac{1}{2}$\n\n$$\n\\frac{a}{b}\n$$')).toBe('设 $\\dfrac{1}{2}$\n\n$$\n\\frac{a}{b}\n$$');
  });
});
