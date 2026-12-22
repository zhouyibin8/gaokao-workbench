/** 手写板：用 Apple Pencil 或手指写，写完交给 AI 识别成文字和公式。 */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { FingerToggle, inkAccepts, useFingerInk } from './penGate';

type Pt = [number, number];

export default function HandwritePad({ title = '手写', doneLabel = '识别', onDone, onCancel }: { title?: string; doneLabel?: string; onDone: (png: Blob) => void; onCancel: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Pt[][]>([]);
  const cur = useRef<Pt[] | null>(null);
  const [count, setCount] = useState(0);
  const [finger, setFinger] = useFingerInk();

  const redraw = () => {
    const c = cv.current!;
    const ctx = c.getContext('2d')!;
    const dpr = c.width / c.clientWidth;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2.6;
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const s of [...strokes.current, ...(cur.current ? [cur.current] : [])]) {
      ctx.beginPath();
      s.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (s.length === 1) ctx.lineTo(s[0][0] + 0.1, s[0][1]);
      ctx.stroke();
    }
  };

  useEffect(() => {
    const c = cv.current!;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    c.width = c.clientWidth * dpr;
    c.height = c.clientHeight * dpr;
    redraw();
  }, []);

  const pos = (e: PointerEvent): Pt => {
    const r = cv.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const down = (e: PointerEvent) => {
    if (!inkAccepts(e, finger)) return; // 默认只认 Pencil，手掌碰到不画
    cv.current!.setPointerCapture(e.pointerId);
    cur.current = [pos(e)];
    redraw();
  };
  const move = (e: PointerEvent) => {
    if (!cur.current || !inkAccepts(e, finger)) return;
    cur.current.push(pos(e));
    redraw();
  };
  const up = () => {
    if (!cur.current) return;
    strokes.current.push(cur.current);
    cur.current = null;
    setCount(strokes.current.length);
  };

  const done = () => {
    const c = cv.current!;
    // 只导出写了字的范围，留白边
    const pts = strokes.current.flat();
    const dpr = c.width / c.clientWidth;
    const pad = 16;
    const x0 = Math.max(0, Math.min(...pts.map((p) => p[0])) - pad) * dpr;
    const y0 = Math.max(0, Math.min(...pts.map((p) => p[1])) - pad) * dpr;
    const x1 = Math.min(c.clientWidth, Math.max(...pts.map((p) => p[0])) + pad) * dpr;
    const y1 = Math.min(c.clientHeight, Math.max(...pts.map((p) => p[1])) + pad) * dpr;
    const out = document.createElement('canvas');
    out.width = Math.max(1, x1 - x0);
    out.height = Math.max(1, y1 - y0);
    out.getContext('2d')!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    out.toBlob((b) => b && onDone(b), 'image/png');
  };

  return (
    <div className="sheet-backdrop">
      <div className="sheet sheet-wide">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <b>{title}</b>
          <span className="row small">
            <span className="muted">{finger ? '手指写字' : '只认 Apple Pencil，手掌可以放在屏幕上'}；写完点「{doneLabel}」</span>
            <FingerToggle finger={finger} setFinger={setFinger} />
          </span>
        </div>
        <canvas ref={cv} className="hwpad" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        <div className="row wrap">
          <button className="primary" disabled={!count} onClick={done}>
            {doneLabel}
          </button>
          <button
            disabled={!count}
            onClick={() => {
              strokes.current.pop();
              setCount(strokes.current.length);
              redraw();
            }}
          >
            撤销
          </button>
          <button
            disabled={!count}
            onClick={() => {
              strokes.current = [];
              setCount(0);
              redraw();
            }}
          >
            清空
          </button>
          <button className="ghost" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}
