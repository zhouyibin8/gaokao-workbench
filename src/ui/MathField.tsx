/**
 * 可视化公式输入（MathLive）+ 自定义屏幕键盘：常用、函数、希腊、单位、化学、字母。
 * 按需加载（约 250 KB gzip），只在点开公式编辑时才下载。
 */
import { useEffect, useRef } from 'react';
import type { MathfieldElement } from 'mathlive';

type Keycap = string | { latex?: string; insert?: string; label?: string; class?: string; width?: number; command?: string };
interface Layout {
  label: string;
  tooltip?: string;
  rows: Keycap[][];
}

const t = (s: string, label = s): Keycap => ({ latex: `\\,\\text{${s}}`, label });
const el = (s: string): Keycap => ({ latex: `\\mathrm{${s}}`, label: s });

const COMMON: Layout = {
  label: '常用',
  rows: [
    ['7', '8', '9', '+', '-', '\\times', '\\div', '=', '(', ')'],
    ['4', '5', '6', { latex: '\\frac{#@}{#?}', label: '分数' }, { latex: '#@^{#?}', label: 'xⁿ' }, { latex: '#@_{#?}', label: 'xₙ' }, { latex: '\\sqrt{#0}', label: '√' }, { latex: '\\sqrt[#?]{#0}', label: 'ⁿ√' }, '<', '>'],
    ['1', '2', '3', '.', ',', '\\pi', '^\\circ', '\\pm', '\\le', '\\ge'],
    ['0', 'x', 'y', 'a', 'b', 'n', '\\ne', '\\approx', '[left]', '[right]'],
    [{ label: '空格', insert: '\\,', width: 2 }, '[backspace]', { label: '完成', command: 'commit', class: 'action', width: 1.5 }],
  ],
};
const FUNC: Layout = {
  label: '函数',
  rows: [
    ['\\sin', '\\cos', '\\tan', '\\log_{#?}', '\\ln', 'e', 'f(x)', "f'(x)", '\\lim_{#?}', '\\infty'],
    [{ latex: '\\vec{#0}', label: '向量' }, { latex: '\\overrightarrow{#0}', label: 'AB→' }, { latex: '|#0|', label: '|x|' }, '\\{#0\\}', '[#0]', '\\in', '\\notin', '\\cup', '\\cap', '\\subseteq'],
    ['\\emptyset', '\\mathbb{R}', '\\mathbb{N}', '\\mathbb{Z}', '\\Rightarrow', '\\Leftrightarrow', '\\perp', '\\parallel', '\\angle', '\\triangle'],
    ['\\sum_{#?}^{#?}', '\\int_{#?}^{#?}', '\\%', '\\cdot', '\\because', '\\therefore', '[left]', '[right]', '[backspace]', { label: '完成', command: 'commit', class: 'action' }],
  ],
};
const UNITS: Layout = {
  label: '单位',
  rows: [
    [t('m'), t('cm'), t('km'), t('s'), t('h'), t('kg'), t('g'), t('N'), t('J'), t('W')],
    [t('m/s'), { latex: '\\,\\text{m/s}^2', label: 'm/s²' }, t('km/h'), t('Pa'), t('V'), t('A'), { latex: '\\,\\Omega', label: 'Ω' }, t('C'), t('T'), t('Hz')],
    [t('mol'), t('L'), t('mL'), { latex: '\\,\\text{mol/L}', label: 'mol/L' }, { latex: '\\,\\text{g/mol}', label: 'g/mol' }, { latex: '\\,{}^\\circ\\text{C}', label: '℃' }, t('K'), t('eV'), { latex: '\\,\\text{kJ/mol}', label: 'kJ/mol' }, t('Wb')],
    ['\\times10^{#?}', '[left]', '[right]', '[backspace]', { label: '完成', command: 'commit', class: 'action', width: 2 }],
  ],
};
const CHEM: Layout = {
  label: '化学',
  rows: [
    [el('H'), el('C'), el('N'), el('O'), el('Na'), el('Mg'), el('Al'), el('Si'), el('P'), el('S')],
    [el('Cl'), el('K'), el('Ca'), el('Fe'), el('Cu'), el('Zn'), el('Ag'), el('Ba'), el('Mn'), el('Br')],
    [{ latex: '#@_{#?}', label: '下标' }, { latex: '^{+}', label: '⁺' }, { latex: '^{-}', label: '⁻' }, { latex: '^{2+}', label: '²⁺' }, { latex: '^{2-}', label: '²⁻' }, { latex: '^{3+}', label: '³⁺' }, { latex: '\\mathrm{e}^{-}', label: 'e⁻' }, '\\uparrow', '\\downarrow', '\\cdot'],
    ['\\rightarrow', '\\rightleftharpoons', { latex: '\\xrightarrow{\\text{#?}}', label: '条件→' }, { latex: '\\xrightarrow{\\triangle}', label: '△→' }, { latex: '\\xrightarrow{\\text{点燃}}', label: '点燃' }, { latex: '\\xrightarrow{\\text{催化剂}}', label: '催化剂' }, '+', '=', '[backspace]', { label: '完成', command: 'commit', class: 'action' }],
  ],
};

let ready: Promise<typeof import('mathlive')> | null = null;
export function loadMathLive() {
  ready ||= import('mathlive').then((ml) => {
    ml.MathfieldElement.fontsDirectory = null; // 用页面已加载的 KaTeX 字体
    ml.MathfieldElement.soundsDirectory = null;
    const kb = (window as unknown as { mathVirtualKeyboard: { layouts: unknown } }).mathVirtualKeyboard;
    kb.layouts = [COMMON, FUNC, 'greek', UNITS, CHEM, 'alphabetic'];
    return ml;
  });
  return ready;
}

export default function MathField({ value, onChange, onCommit, autoFocus }: { value: string; onChange: (latex: string) => void; onCommit?: () => void; autoFocus?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const mf = useRef<MathfieldElement | null>(null);
  const cb = useRef({ onChange, onCommit });
  cb.current = { onChange, onCommit };

  useEffect(() => {
    let alive = true;
    loadMathLive().then((ml) => {
      if (!alive || !box.current) return;
      const f = new ml.MathfieldElement();
      // 有些选项要等元素挂到页面上才能设，否则会报 Mathfield not mounted
      f.setAttribute('math-virtual-keyboard-policy', 'manual');
      f.setAttribute('smart-fence', 'on');
      f.addEventListener('input', () => cb.current.onChange(f.value));
      f.addEventListener('change', () => cb.current.onCommit?.());
      f.addEventListener('focusin', () => (window as unknown as { mathVirtualKeyboard: { show: () => void } }).mathVirtualKeyboard.show());
      box.current.appendChild(f);
      f.value = value;
      requestAnimationFrame(() => {
        try {
          f.menuItems = [];
        } catch {
          /* 菜单只是隐藏，失败无所谓（CSS 也隐藏了菜单按钮） */
        }
      });
      mf.current = f;
      if (autoFocus) setTimeout(() => f.focus(), 50);
    });
    return () => {
      alive = false;
      (window as unknown as { mathVirtualKeyboard?: { hide: () => void } }).mathVirtualKeyboard?.hide();
      mf.current?.remove();
      mf.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (mf.current && mf.current.value !== value) mf.current.value = value;
  }, [value]);

  return <div className="mathfield" ref={box} />;
}
