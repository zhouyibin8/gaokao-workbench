/**
 * 文字 + 公式混排编辑器：文字直接打，公式显示成排好版的样子（不显示 LaTeX 源码），
 * 点公式 → 弹出公式键盘修改；「∑ 公式」插入新公式。存储仍是 Markdown + $LaTeX$。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import katex from 'katex';
import 'katex/contrib/mhchem';
import { joinMath, roomyLatex, splitMath, type Segment } from '../lib/mathtext';
import MathField from './MathField';

const ZW = '\u200B';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function mathHTML(latex: string, display: boolean): string {
  const html = katex.renderToString(display ? latex || '\\square' : roomyLatex(latex || '\\square'), { throwOnError: false, strict: false, displayMode: false });
  return `<span class="mt-math${display ? ' mt-display' : ''}" contenteditable="false" data-latex="${esc(latex).replace(/"/g, '&quot;')}" data-display="${display ? 1 : 0}">${html}</span>`;
}

function toHTML(value: string): string {
  return splitMath(value)
    .map((s) => (s.type === 'text' ? esc(s.value).replace(/\n/g, '<br>') : mathHTML(s.value, s.display) + ZW))
    .join('');
}

/** 把编辑区的 DOM 读回成 Markdown + $LaTeX$ */
export function serialize(root: HTMLElement): string {
  const segs: Segment[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = segs[segs.length - 1];
    if (last?.type === 'text') last.value += t;
    else segs.push({ type: 'text', value: t });
  };
  const walk = (n: Node, top: boolean) => {
    n.childNodes.forEach((c, i) => {
      if (c.nodeType === Node.TEXT_NODE) pushText((c.textContent || '').replace(/\u200B/g, '').replace(/\u00a0/g, ' '));
      else if (c instanceof HTMLElement) {
        if (c.classList.contains('mt-math')) segs.push({ type: 'math', value: c.dataset.latex || '', display: c.dataset.display === '1' });
        else if (c.tagName === 'BR') pushText('\n');
        else {
          const block = c.tagName === 'DIV' || c.tagName === 'P';
          if (block && top && i > 0) {
            const last = segs[segs.length - 1];
            if (!(last?.type === 'text' && last.value.endsWith('\n'))) pushText('\n');
          }
          walk(c, false);
        }
      }
    });
  };
  walk(root, true);
  return joinMath(segs).replace(/\n$/, '');
}

interface SheetState {
  latex: string;
  target: HTMLElement | null; // 正在改的公式；null = 新插入
}

export default function MathText({
  value,
  onChange,
  placeholder,
  rows = 3,
  tools,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
  tools?: ReactNode;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const range = useRef<Range | null>(null);
  const [sheet, setSheet] = useState<SheetState | null>(null);

  useEffect(() => {
    if (ref.current && value !== last.current) {
      ref.current.innerHTML = toHTML(value);
      last.current = value;
    }
  }, [value]);

  const emit = () => {
    if (!ref.current) return;
    const v = serialize(ref.current);
    last.current = v;
    onChange(v);
  };

  const saveRange = () => {
    const sel = window.getSelection();
    if (sel?.rangeCount && ref.current?.contains(sel.anchorNode)) range.current = sel.getRangeAt(0).cloneRange();
  };

  const openInsert = () => {
    saveRange();
    setSheet({ latex: '', target: null });
  };

  const applySheet = (latex: string, remove = false) => {
    const root = ref.current;
    if (!root || !sheet) return setSheet(null);
    if (sheet.target) {
      if (remove || !latex.trim()) sheet.target.remove();
      else sheet.target.outerHTML = mathHTML(latex, sheet.target.dataset.display === '1');
    } else if (latex.trim()) {
      const tpl = document.createElement('template');
      tpl.innerHTML = mathHTML(latex, false) + ZW;
      const frag = tpl.content;
      const lastNode = frag.lastChild;
      const r = range.current && root.contains(range.current.startContainer) ? range.current : null;
      if (r) {
        r.deleteContents();
        r.insertNode(frag);
      } else root.appendChild(frag);
      if (lastNode) {
        const sel = window.getSelection();
        const nr = document.createRange();
        nr.setStartAfter(lastNode);
        nr.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(nr);
      }
    }
    setSheet(null);
    emit();
  };

  return (
    <div className="mt">
      <div className="mt-tools row wrap">
        {label && <span className="mt-label">{label}</span>}
        <button type="button" className="chip" onMouseDown={(e) => e.preventDefault()} onClick={openInsert}>
          ∑ 公式
        </button>
        {tools}
      </div>
      <div
        ref={ref}
        className="mt-edit"
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        style={{ minHeight: `${rows * 1.7 + 1}em` }}
        onInput={emit}
        onBlur={saveRange}
        onKeyUp={saveRange}
        onClick={(e) => {
          const m = (e.target as HTMLElement).closest('.mt-math') as HTMLElement | null;
          if (m && ref.current?.contains(m)) setSheet({ latex: m.dataset.latex || '', target: m });
          else saveRange();
        }}
        onPaste={(e) => {
          e.preventDefault();
          document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
        }}
      />
      {sheet && <FormulaSheet initial={sheet.latex} editing={!!sheet.target} onDone={applySheet} onCancel={() => setSheet(null)} />}
    </div>
  );
}

function FormulaSheet({ initial, editing, onDone, onCancel }: { initial: string; editing: boolean; onDone: (latex: string, remove?: boolean) => void; onCancel: () => void }) {
  const [latex, setLatex] = useState(initial);
  const cur = useRef(initial);
  cur.current = latex;
  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <b>{editing ? '修改公式' : '插入公式'}</b>
          <span className="muted small">用下面的键盘输入，切换「常用 / 函数 / 单位 / 化学」</span>
        </div>
        <MathField value={latex} onChange={setLatex} onCommit={() => onDone(cur.current)} autoFocus />
        <div className="row wrap">
          <button className="primary" onClick={() => onDone(latex)}>
            完成
          </button>
          {editing && (
            <button className="danger" onClick={() => onDone('', true)}>
              删除公式
            </button>
          )}
          <button className="ghost" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}
