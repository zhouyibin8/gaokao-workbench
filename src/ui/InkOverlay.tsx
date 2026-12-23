/**
 * 审题圈画层：盖在题目上的一层透明画布，用 Apple Pencil 圈关键条件、划荧光、英语长句画「/」断句。
 * 平时不挡手指（可以照常点选项、滚动）；点「圈画」打开后才接笔。笔迹按题目框的比例存，旋转屏幕也对得上。
 * 只在这一屏有效，不保存。
 */
import { fillPen } from '../lib/ink';
import { useFingerInk } from './penGate';
import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';

type Tool = 'pen' | 'hl' | 'eraser';
interface Stroke {
  tool: 'pen' | 'hl';
  /** 相对题目框的坐标（0–1），第三个数是笔的压力 */
  pts: [number, number, number?][];
}
const STYLE = {
  pen: { color: '#d23a3a', w: 2.4, alpha: 1 },
  hl: { color: '#ffd84a', w: 16, alpha: 0.45 },
};

export default function InkOverlay({ children, hint }: { children: ReactNode; hint?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [on, setOn] = useState(false);
  const [tool, setTool] = useState<Tool>('pen');
  const [finger, setFinger] = useFingerInk(); // 全站记住
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const cur = useRef<Stroke | null>(null);

  const draw = useCallback(() => {
    const c = cv.current;
    const w = wrap.current;
    if (!c || !w) return;
    const dpr = window.devicePixelRatio || 1;
    const W = w.clientWidth;
    const H = w.clientHeight;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of [...strokes, ...(cur.current ? [cur.current] : [])]) {
      const st = STYLE[s.tool];
      if (s.tool === 'pen') {
        // 钢笔：压力变粗细、带笔锋
        fillPen(ctx, s.pts.map(([x, y, p]) => [x * W, y * H, p]), st.color, { size: st.w * 1.4, pressure: s.pts.some((q) => q[2] !== undefined && q[2] !== 0.5), done: s !== cur.current });
        continue;
      }
      ctx.globalAlpha = st.alpha;
      ctx.strokeStyle = st.color;
      ctx.lineWidth = st.w;
      ctx.beginPath();
      s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)));
      if (s.pts.length === 1) ctx.lineTo(s.pts[0][0] * W + 0.1, s.pts[0][1] * H);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }, [strokes]);

  useEffect(draw, [draw]);
  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [draw]);

  // iPad Safari：Apple Pencil 在 touch-action 允许滚动的地方也会拖动页面，得在 touchstart 里拦住笔（手指照常滚动）
  useEffect(() => {
    const c = cv.current;
    if (!c || !on) return;
    const stop = (e: TouchEvent) => {
      const t = e.touches[0] as Touch & { touchType?: string };
      if (t?.touchType === 'stylus' || finger) e.preventDefault();
    };
    c.addEventListener('touchstart', stop, { passive: false });
    c.addEventListener('touchmove', stop, { passive: false });
    return () => {
      c.removeEventListener('touchstart', stop);
      c.removeEventListener('touchmove', stop);
    };
  }, [on, finger]);

  const rel = (e: PointerEvent): [number, number, number] => {
    const r = wrap.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5];
  };
  const accepts = (e: PointerEvent) => e.pointerType === 'pen' || e.pointerType === 'mouse' || finger;
  const eraseAt = (p: [number, number, number]) => {
    const r = wrap.current!.getBoundingClientRect();
    const near = (s: Stroke) => s.pts.some(([x, y]) => Math.hypot((x - p[0]) * r.width, (y - p[1]) * r.height) < 14);
    setStrokes((ss) => (ss.some(near) ? ss.filter((s) => !near(s)) : ss));
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = rel(e);
    if (tool === 'eraser') {
      cur.current = { tool: 'pen', pts: [] };
      eraseAt(p);
      return;
    }
    cur.current = { tool, pts: [p] };
    draw();
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!cur.current) return;
    const p = rel(e);
    if (tool === 'eraser') return eraseAt(p);
    // Pencil 一帧有好几个点，全收进来线条才顺
    const evs = (e.nativeEvent as globalThis.PointerEvent).getCoalescedEvents?.() || [];
    if (evs.length > 1) for (const ce of evs) cur.current.pts.push(rel(ce as unknown as PointerEvent));
    else cur.current.pts.push(p);
    draw();
  };
  const up = () => {
    const s = cur.current;
    cur.current = null;
    if (s && s.pts.length) setStrokes((ss) => [...ss, s]);
  };

  return (
    <div className="ink-wrap">
      <div className="ink-bar no-print">
        <button className={`small ${on ? 'on' : 'ghost'}`} onClick={() => setOn(!on)} aria-pressed={on} title={hint}>
          🖊 {on ? '圈画中' : '圈画题目'}
        </button>
        {on && (
          <>
            <span className="seg">
              <button className={tool === 'pen' ? 'on' : ''} onClick={() => setTool('pen')} aria-label="红笔">
                <i className="sb-dot" style={{ background: STYLE.pen.color }} /> 圈
              </button>
              <button className={tool === 'hl' ? 'on' : ''} onClick={() => setTool('hl')} aria-label="荧光笔">
                <i className="sb-dot" style={{ background: STYLE.hl.color }} /> 荧光
              </button>
              <button className={tool === 'eraser' ? 'on' : ''} onClick={() => setTool('eraser')} aria-label="擦掉一笔">
                擦
              </button>
            </span>
            <button className="small ghost" disabled={!strokes.length} onClick={() => setStrokes(strokes.slice(0, -1))}>
              撤销
            </button>
            <button className="small ghost" disabled={!strokes.length} onClick={() => setStrokes([])}>
              清空
            </button>
            <label className="check small">
              <input type="checkbox" checked={finger} onChange={(e) => setFinger(e.target.checked)} />
              用手指画
            </label>
            {hint && <span className="muted small">{hint}</span>}
          </>
        )}
      </div>
      <div className="ink-area" ref={wrap}>
        {children}
        <canvas
          ref={cv}
          className={`ink-canvas ${on ? 'on' : ''}`}
          style={{ touchAction: on && finger ? 'none' : on ? 'pan-y pinch-zoom' : undefined }}
          onPointerDown={on ? down : undefined}
          onPointerMove={on ? move : undefined}
          onPointerUp={up}
          onPointerCancel={up}
          aria-hidden
        />
      </div>
    </div>
  );
}
