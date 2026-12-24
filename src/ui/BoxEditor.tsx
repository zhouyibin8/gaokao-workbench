/**
 * 在照片上框区域（题目 / 图形 / 我的解答）：选中一个标签，再在图上拖动框出来。
 * 坐标统一用 0–1000 归一化。
 */
import { useRef, useState, type PointerEvent } from 'react';
import type { Box } from '../lib/imageproc';

export interface Boxes {
  question: Box | null;
  figures: Box[];
  answer: Box | null;
  key?: Box | null;
}
type Target = { kind: 'question' } | { kind: 'answer' } | { kind: 'key' } | { kind: 'figure'; i: number };

const label = (t: Target, figOffset = 0) => (t.kind === 'question' ? '题目' : t.kind === 'key' ? '标准答案/解析' : t.kind === 'answer' ? '我的解答' : `图${t.i + 1 + figOffset}`);
const same = (a: Target, b: Target) => a.kind === b.kind && (a.kind !== 'figure' || (b.kind === 'figure' && a.i === b.i));

export default function BoxEditor({
  src,
  boxes,
  onChange,
  busy,
  initial = 'question',
  figOffset = 0,
}: {
  src: string;
  boxes: Boxes;
  onChange: (b: Boxes) => void;
  /** 显示在图上的进度文字 */
  busy?: string;
  /** 一开始选中哪个标签（照片已经裁成一道题时，先框图形） */
  initial?: 'question' | 'figure' | 'answer';
  /** 分页时前面几页已有的图形数，标签接着编号 */
  figOffset?: number;
}) {
  const [target, setTarget] = useState<Target>(initial === 'figure' ? { kind: 'figure', i: boxes.figures.length } : { kind: initial });
  const [drag, setDrag] = useState<Box | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<[number, number] | null>(null);

  const pt = (e: PointerEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(1000, ((e.clientX - r.left) / r.width) * 1000)), Math.max(0, Math.min(1000, ((e.clientY - r.top) / r.height) * 1000))];
  };
  const down = (e: PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    start.current = pt(e);
    setDrag([...start.current, ...start.current] as Box);
  };
  const move = (e: PointerEvent) => {
    if (!start.current) return;
    const [x, y] = pt(e);
    const [x0, y0] = start.current;
    setDrag([Math.min(x0, x), Math.min(y0, y), Math.max(x0, x), Math.max(y0, y)]);
  };
  const up = () => {
    const b = drag;
    start.current = null;
    setDrag(null);
    if (!b || b[2] - b[0] < 15 || b[3] - b[1] < 15) return;
    const rounded = b.map(Math.round) as Box;
    if (target.kind === 'question') onChange({ ...boxes, question: rounded });
    else if (target.kind === 'key') onChange({ ...boxes, key: rounded });
    else if (target.kind === 'answer') onChange({ ...boxes, answer: rounded });
    else {
      const figs = [...boxes.figures];
      figs[target.i] = rounded;
      onChange({ ...boxes, figures: figs });
    }
  };

  const all: { t: Target; b: Box | null; cls: string }[] = [
    { t: { kind: 'question' }, b: boxes.question, cls: 'bx-q' },
    ...boxes.figures.map((b, i) => ({ t: { kind: 'figure', i } as Target, b, cls: 'bx-f' })),
    { t: { kind: 'key' }, b: boxes.key??null, cls:'bx-key' },
    { t: { kind: 'answer' }, b: boxes.answer, cls: 'bx-a' },
  ];
  const removeFigure = (i: number) => {
    onChange({ ...boxes, figures: boxes.figures.filter((_, j) => j !== i) });
    setTarget({ kind: 'question' });
  };

  return (
    <div className="bxe">
      <div className="row wrap small">
        <span className="muted">点一个标签，再在图上拖动框出来：</span>
        {all.map(({ t, b, cls }) => (
          <button key={label(t, figOffset)} className={`chip ${cls} ${same(t, target) ? 'on' : ''}`} onClick={() => setTarget(t)}>
            {label(t, figOffset)}
            {!b && ' （无）'}
          </button>
        ))}
        <button
          className={`chip bx-f ${target.kind === 'figure' && target.i === boxes.figures.length ? 'on' : ''}`}
          onClick={() => setTarget({ kind: 'figure', i: boxes.figures.length })}
        >
          ＋图形{target.kind === 'figure' && target.i === boxes.figures.length ? '（在图上拖动）' : ''}
        </button>
        {target.kind === 'figure' && target.i < boxes.figures.length && (
          <button className="chip danger" onClick={() => removeFigure(target.i)}>
            删除图{target.i + 1 + figOffset}
          </button>
        )}
        {target.kind === 'key' && boxes.key && <button className="chip danger" onClick={()=>onChange({...boxes,key:null})}>不要标准答案框</button>}
        {target.kind === 'answer' && boxes.answer && (
          <button className="chip danger" onClick={() => onChange({ ...boxes, answer: null })}>
            不要解答框
          </button>
        )}
      </div>
      <div className="bxe-stage" ref={ref} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <img src={src} alt="照片" draggable={false} />
        {all.map(({ t, b, cls }) =>
          b ? (
            <div
              key={label(t, figOffset)}
              className={`bx ${cls} ${same(t, target) ? 'on' : ''}`}
              style={{ left: `${b[0] / 10}%`, top: `${b[1] / 10}%`, width: `${(b[2] - b[0]) / 10}%`, height: `${(b[3] - b[1]) / 10}%` }}
            >
              <span>{label(t, figOffset)}</span>
            </div>
          ) : null,
        )}
        {drag && (
          <div className="bx bx-drag" style={{ left: `${drag[0] / 10}%`, top: `${drag[1] / 10}%`, width: `${(drag[2] - drag[0]) / 10}%`, height: `${(drag[3] - drag[1]) / 10}%` }} />
        )}
        {busy && <div className="bxe-busy">{busy}</div>}
      </div>
    </div>
  );
}
