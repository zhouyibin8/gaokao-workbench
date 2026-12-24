/**
 * 复习用的内置草稿板：Apple Pencil 直接在屏幕上演算，不用举起 iPad 拍草稿纸。
 * - 笔（或鼠标）写字；手指单指拖动、双指缩放（第一次用笔之后，手掌碰到不会乱画）
 * - 纸张宽 1000 个单位，往下写满了点「加一页」；笔画按纸张坐标存，缩放不糊
 * - 橡皮擦整笔擦掉；撤销；清空
 * - 交卷时只截有字的范围，白底 JPEG，最长边 1600，体积小
 */
import { fillPen } from '../lib/ink';
import { useFingerInk } from './penGate';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type PointerEvent, type WheelEvent } from 'react';

type Pt = [number, number, number]; // x, y（纸张坐标）, 压力
interface Stroke {
  /** 脚手架模板（方框、箭头）：不算「写过」，学生没写时不导出 */
  tpl?: boolean;
  /** 荧光笔：半透明粗笔 */
  hl?: boolean;
  pts: Pt[];
  color: string;
  w: number;
}
export interface ScratchBoardHandle {
  /** 把写过的内容导出成图片；没写过返回 null */
  exportImage: () => Promise<Blob | null>;
  hasInk: () => boolean;
}

const PAGE_W = 1000;
const PAGE_H = 1300;
const COLORS = [
  { c: '#1a1a1a', name: '黑' },
  { c: '#1f5fd1', name: '蓝' },
  { c: '#d23a3a', name: '红' },
];
/** 物理受力分析：每种力一个颜色（画受力图时不会混） */
const FORCE_COLORS = [
  { c: '#1a1a1a', name: '黑', label: '' },
  { c: '#d23a3a', name: '重力', label: 'G' },
  { c: '#1f5fd1', name: '弹力', label: 'N' },
  { c: '#1e8a4a', name: '摩擦力', label: 'f' },
  { c: '#d07a12', name: '拉力 / 外力', label: 'F' },
  { c: '#8a3ccf', name: '电场 / 磁场力', label: 'qE' },
];
export type Scaffold = 'force' | 'chain';

/** 生物因果链：顶部三个方框 + 箭头（原因 → 过程 → 结果），在框里写 */
function chainTemplate(): Stroke[] {
  const out: Stroke[] = [];
  const line = (pts: [number, number][]) => out.push({ tpl: true, color: '#b8c0cc', w: 2.2, pts: pts.map(([x, y]) => [x, y, 0.5] as Pt) });
  const boxW = 250;
  const boxH = 150;
  const y = 60;
  const xs = [40, 375, 710];
  for (const x of xs) line([[x, y], [x + boxW, y], [x + boxW, y + boxH], [x, y + boxH], [x, y]]);
  for (const x of [xs[0] + boxW, xs[1] + boxW]) {
    const ay = y + boxH / 2;
    line([[x + 10, ay], [x + 75, ay]]);
    line([[x + 60, ay - 12], [x + 75, ay], [x + 60, ay + 12]]);
  }
  return out;
}

/** 把一组笔画画到 ctx 上（ctx 已经设好纸张坐标→像素的变换） */
function paint(ctx: CanvasRenderingContext2D, strokes: Stroke[], liveRef?: Stroke | null) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.globalAlpha = s.hl ? 0.38 : 1;
    if (s.hl) {
      // 荧光笔不随压力变粗细，整条一笔画完，重叠处不会叠深
      ctx.lineWidth = s.w;
      ctx.beginPath();
      s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (s.pts.length === 1) ctx.lineTo(s.pts[0][0] + 0.1, s.pts[0][1]);
      ctx.stroke();
      continue;
    }
    // 钢笔：按 Pencil 压力变粗细、起笔收笔带尖（没有压力的输入按速度模拟）
    fillPen(ctx, s.pts, s.color, { size: s.w * 1.3, pressure: s.pts.some((q) => q[2] !== 0.5), done: s !== liveRef });
  }
  ctx.globalAlpha = 1;
}

/** 所有笔画的外接框（纸张坐标） */
export function inkBounds(strokes: { pts: Pt[]; w: number }[]): { x: number; y: number; w: number; h: number } | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of strokes)
    for (const [x, y] of s.pts) {
      x0 = Math.min(x0, x - s.w);
      y0 = Math.min(y0, y - s.w);
      x1 = Math.max(x1, x + s.w);
      y1 = Math.max(y1, y + s.w);
    }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const ScratchBoard = forwardRef<ScratchBoardHandle, { onInk?: (has: boolean) => void; height?: string; scaffold?: Scaffold; onDone?: () => void; doneDisabled?: boolean; pencilFirst?: boolean }>(function ScratchBoard(
  { onInk, height = 'min(62vh, 680px)', scaffold, onDone, doneDisabled, pencilFirst = false },
  ref,
) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState<Stroke[]>(() => (scaffold === 'chain' ? chainTemplate() : []));
  const palette = scaffold === 'force' ? FORCE_COLORS : COLORS.map((x) => ({ ...x, label: '' }));
  const history = useRef<Stroke[][]>([]);
  const cur = useRef<Stroke | null>(null);
  const [pages, setPages] = useState(1);
  const [tool, setTool] = useState<'pen' | 'eraser' | 'hl'>('pen');
  const [color, setColor] = useState(COLORS[0].c);
  const [penSeen, setPenSeen] = useState(false);
  const [globalFinger, setGlobalFinger] = useFingerInk();
  const [localFinger, setLocalFinger] = useState(false);
  const fingerDraw = pencilFirst ? localFinger : globalFinger;
  const setFingerDraw = pencilFirst ? setLocalFinger : setGlobalFinger;
  const writingPointer = useRef<number | null>(null);
  // 视图：scale = 每个纸张单位多少 CSS 像素；ox / oy = 纸张左上角在画布上的位置
  const view = useRef({ scale: 1, ox: 0, oy: 0 });
  const [zoomPct, setZoomPct] = useState(100);
  const fit = useRef(1);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; cx: number; cy: number; scale: number; ox: number; oy: number } | null>(null);
  const erasing = useRef(false);
  const raf = useRef(0);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const pageH = PAGE_H * pages;

  const draw = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const c = cv.current;
      if (!c) return;
      const ctx = c.getContext('2d')!;
      const dpr = c.width / Math.max(1, c.clientWidth);
      const { scale, ox, oy } = view.current;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#eceae4';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, PAGE_W, PAGE_H * pages);
      // 淡淡的横线，写得整齐一点
      ctx.strokeStyle = '#eef1f6';
      ctx.lineWidth = 1.2;
      for (let y = 60; y < PAGE_H * pages; y += 60) {
        ctx.beginPath();
        ctx.moveTo(20, y);
        ctx.lineTo(PAGE_W - 20, y);
        ctx.stroke();
      }
      ctx.strokeStyle = '#d9dde5';
      ctx.setLineDash([8, 8]);
      for (let p = 1; p < pages; p++) {
        ctx.beginPath();
        ctx.moveTo(0, PAGE_H * p);
        ctx.lineTo(PAGE_W, PAGE_H * p);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      paint(ctx, [...strokesRef.current, ...(cur.current ? [cur.current] : [])], cur.current);
    });
  }, [pages]);

  /** 限制平移范围：纸张不能拖出视野太多 */
  const clamp = () => {
    const c = cv.current!;
    const v = view.current;
    const pw = PAGE_W * v.scale;
    const ph = PAGE_H * pages * v.scale;
    const W = c.clientWidth;
    const H = c.clientHeight;
    v.ox = pw <= W ? (W - pw) / 2 : Math.min(40, Math.max(W - pw - 40, v.ox));
    v.oy = Math.min(40, Math.max(Math.min(0, H - ph - 40), v.oy));
  };

  const fitWidth = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    fit.current = (c.clientWidth - 16) / PAGE_W;
    view.current = { scale: fit.current, ox: 8, oy: 8 };
    setZoomPct(100);
    draw();
  }, [draw]);

  useEffect(() => {
    const c = cv.current!;
    const ro = new ResizeObserver(() => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      c.width = Math.round(c.clientWidth * dpr);
      c.height = Math.round(c.clientHeight * dpr);
      if (!fit.current || fit.current === 1) fitWidth();
      else draw();
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [draw, fitWidth]);
  useEffect(() => draw(), [strokes, draw]);
  const inked = strokes.some((x) => !x.tpl);
  useEffect(() => onInk?.(inked), [inked, onInk]);

  const zoomAt = (factor: number, cx: number, cy: number) => {
    const v = view.current;
    const next = Math.min(fit.current * 4, Math.max(fit.current * 0.5, v.scale * factor));
    v.ox = cx - ((cx - v.ox) * next) / v.scale;
    v.oy = cy - ((cy - v.oy) * next) / v.scale;
    v.scale = next;
    clamp();
    setZoomPct(Math.round((next / fit.current) * 100));
    draw();
  };

  const toPaper = (e: PointerEvent): Pt => {
    const r = cv.current!.getBoundingClientRect();
    const v = view.current;
    const p = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5;
    return [(e.clientX - r.left - v.ox) / v.scale, (e.clientY - r.top - v.oy) / v.scale, p];
  };
  const commit = (next: Stroke[]) => {
    history.current.push(strokesRef.current);
    if (history.current.length > 100) history.current.shift();
    setStrokes(next);
  };
  const eraseAt = ([x, y]: Pt) => {
    const r = 14;
    const left = strokesRef.current.filter((s) => !s.pts.some(([px, py]) => Math.abs(px - x) < r + s.w && Math.abs(py - y) < r + s.w));
    if (left.length !== strokesRef.current.length) {
      strokesRef.current = left;
      setStrokes(left);
    }
  };
  const writes = (e: PointerEvent) => e.pointerType === 'pen' || e.pointerType === 'mouse' || (e.pointerType === 'touch' && fingerDraw && !penSeen);

  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (pencilFirst && (writingPointer.current !== null || (e.pointerType === 'touch' && (!fingerDraw || penSeen)))) return;
    if (e.pointerType === 'pen' && !penSeen) setPenSeen(true);
    if (writes(e) && touches.current.size === 0) {
      cv.current!.setPointerCapture(e.pointerId);
      writingPointer.current = e.pointerId;
      if (tool === 'eraser') {
        history.current.push(strokesRef.current);
        erasing.current = true;
        eraseAt(toPaper(e));
      } else {
        cur.current = tool === 'hl' ? { pts: [toPaper(e)], color: '#f5c518', w: 22, hl: true } : { pts: [toPaper(e)], color, w: 3.2 };
        draw();
      }
      return;
    }
    if (e.pointerType !== 'touch') return;
    // 手指：单指平移，双指缩放
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cv.current!.setPointerCapture(e.pointerId);
    if (touches.current.size === 2) {
      const [a, b] = [...touches.current.values()];
      const r = cv.current!.getBoundingClientRect();
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top, ...view.current };
    }
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (pencilFirst && writingPointer.current !== e.pointerId) return;
    if (cur.current && writes(e)) {
      const evs = (e.nativeEvent as globalThis.PointerEvent).getCoalescedEvents?.() || [];
      if (evs.length > 1) for (const ce of evs) cur.current.pts.push(toPaper(ce as unknown as PointerEvent));
      else cur.current.pts.push(toPaper(e));
      draw();
      return;
    }
    if (erasing.current && writes(e)) return eraseAt(toPaper(e));
    const t = touches.current.get(e.pointerId);
    if (!t) return;
    const v = view.current;
    if (touches.current.size === 1) {
      v.ox += e.clientX - t.x;
      v.oy += e.clientY - t.y;
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      clamp();
      draw();
    } else if (touches.current.size === 2 && pinch.current) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [a, b] = [...touches.current.values()];
      const p = pinch.current;
      const next = Math.min(fit.current * 4, Math.max(fit.current * 0.5, (p.scale * Math.hypot(a.x - b.x, a.y - b.y)) / p.d));
      const r = cv.current!.getBoundingClientRect();
      const cx = (a.x + b.x) / 2 - r.left;
      const cy = (a.y + b.y) / 2 - r.top;
      v.scale = next;
      v.ox = cx - ((p.cx - p.ox) * next) / p.scale;
      v.oy = cy - ((p.cy - p.oy) * next) / p.scale;
      clamp();
      setZoomPct(Math.round((next / fit.current) * 100));
      draw();
    }
  };
  const up = (e: PointerEvent<HTMLCanvasElement>) => {
    if (pencilFirst && writingPointer.current !== e.pointerId) return;
    writingPointer.current = null;
    if (cur.current) {
      const s = cur.current;
      cur.current = null;
      commit([...strokesRef.current, s]);
      // 写到最后一页底部附近，自动加一页
      if (s.pts.some(([, y]) => y > pageH - 120)) setPages((n) => n + 1);
      return;
    }
    if (erasing.current) {
      erasing.current = false;
      return;
    }
    touches.current.delete(e.pointerId);
    if (touches.current.size < 2) pinch.current = null;
  };
  const wheel = (e: WheelEvent<HTMLCanvasElement>) => {
    const r = cv.current!.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) return zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top);
    view.current.oy -= e.deltaY;
    view.current.ox -= e.deltaX;
    clamp();
    draw();
  };

  useImperativeHandle(ref, () => ({
    hasInk: () => strokesRef.current.some((x) => !x.tpl),
    exportImage: async () => {
      const b = inkBounds(strokesRef.current);
      if (!b) return null;
      const pad = 24;
      const x = Math.max(0, b.x - pad);
      const y = Math.max(0, b.y - pad);
      const w = Math.min(PAGE_W, b.x + b.w + pad) - x;
      const h = b.y + b.h + pad - y;
      const k = Math.min(1.6, 1600 / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.setTransform(k, 0, 0, k, -x * k, -y * k);
      paint(ctx, strokesRef.current);
      return new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.85));
    },
  }));

  // 拇指快捷栏：草稿板左边一列，跟着草稿板走；左手拿 iPad 时大拇指够得着，右手握笔不用离开纸面
  const thumbBar = (
      <div className="thumb-bar no-print" role="toolbar" aria-label="快捷栏">
        <button disabled={!history.current.length} onClick={() => setStrokes(history.current.pop() || [])}>
          ↶<span>撤销</span>
        </button>
        <button className={tool === 'hl' ? 'on' : ''} onClick={() => setTool(tool === 'hl' ? 'pen' : 'hl')}>
          🖍<span>荧光</span>
        </button>
        <button className={tool === 'eraser' ? 'on' : ''} onClick={() => setTool(tool === 'eraser' ? 'pen' : 'eraser')}>
          ⌫<span>擦除</span>
        </button>
        {onDone && (
          <button className="primary" disabled={doneDisabled} onClick={onDone}>
            ✓<span>写完了</span>
          </button>
        )}
      </div>
  );

  return (
    <div className="sboard">

      <div className="row wrap sb-tools">
        <div className="seg">
          <button className={tool === 'pen' ? 'on' : ''} onClick={() => setTool('pen')} aria-label="笔">
            ✏️ 笔
          </button>
          <button className={tool === 'eraser' ? 'on' : ''} onClick={() => setTool('eraser')} aria-label="橡皮">
            橡皮
          </button>
        </div>
        <div className="seg">
          {palette.map((x) => (
            <button key={x.c} className={color === x.c && tool === 'pen' ? 'on' : ''} onClick={() => (setColor(x.c), setTool('pen'))} aria-label={x.label ? x.name : `${x.name}色`} title={x.name}>
              <i className="sb-dot" style={{ background: x.c }} />
              {x.label && <span className="sb-flabel">{x.label}</span>}
            </button>
          ))}
        </div>
        <button className="small ghost" disabled={!strokes.length} onClick={() => confirm('清空草稿板？') && commit([])}>
          清空
        </button>
        <span className="sb-zoom">
          <button className="small ghost" onClick={() => zoomAt(1 / 1.25, cv.current!.clientWidth / 2, cv.current!.clientHeight / 2)} aria-label="缩小">
            −
          </button>
          <button className="small ghost" onClick={fitWidth} title="适应宽度">
            {zoomPct}%
          </button>
          <button className="small ghost" onClick={() => zoomAt(1.25, cv.current!.clientWidth / 2, cv.current!.clientHeight / 2)} aria-label="放大">
            ＋
          </button>
        </span>
        <button className="small ghost" onClick={() => setPages((n) => n + 1)}>
          ＋ 加一页
        </button>
        {!penSeen && (
          <label className="check small">
            <input type="checkbox" checked={fingerDraw} onChange={(e) => setFingerDraw(e.target.checked)} /> 用手指写
          </label>
        )}
      </div>
      <div className="sb-body">
        {thumbBar}
        <div ref={wrap} className="sb-wrap" style={{ height }}>
          <canvas ref={cv} className="sb-canvas" aria-label="草稿板" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={pencilFirst ? up : undefined} onWheel={wheel} />
        </div>
      </div>
      <p className="muted small sb-hint">{pencilFirst && (!fingerDraw || penSeen) ? 'Apple Pencil 写字，手指触碰画布不会移动纸张。可用工具栏缩放。' : penSeen ? 'Apple Pencil 写字，手指拖动、双指缩放。' : fingerDraw ? '手指写字；拖动纸张用两指，或右上角缩放。' : '用 Apple Pencil 写（或勾「用手指写」）；手指拖动、双指缩放。'}</p>
    </div>
  );
});

export default ScratchBoard;
