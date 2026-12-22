/**
 * 插图编辑：白色画笔擦掉多余的字和痕迹、裁剪、撤销。
 * 操作记成列表（画笔笔画 / 裁剪），撤销时从原图重放，不用存很多张中间图，iPad 内存够用。
 */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Box } from '../lib/imageproc';
import { FingerToggle, inkAccepts, useFingerInk } from './penGate';

type Op = { kind: 'stroke'; w: number; pts: [number, number][] } | { kind: 'crop'; x: number; y: number; w: number; h: number };
const MAX_EDGE = 2000;
const SIZES = [
  { name: '细', k: 0.012 },
  { name: '中', k: 0.03 },
  { name: '粗', k: 0.06 },
];

function drawStroke(ctx: CanvasRenderingContext2D, op: Extract<Op, { kind: 'stroke' }>) {
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = op.w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const [p0, ...rest] = op.pts;
  if (!rest.length) {
    ctx.beginPath();
    ctx.arc(p0[0], p0[1], op.w / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(p0[0], p0[1]);
  for (const p of rest) ctx.lineTo(p[0], p[1]);
  ctx.stroke();
}

export default function ImageEditor({ src, title = '编辑图片', startCrop, onDone, onCancel }: { src: Blob; title?: string; startCrop?: boolean; onDone: (b: Blob) => void; onCancel: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const base = useRef<HTMLImageElement | null>(null);
  const scale = useRef(1);
  const [ops, setOps] = useState<Op[]>([]);
  const [mode, setMode] = useState<'erase' | 'crop'>(startCrop ? 'crop' : 'erase');
  const [size, setSize] = useState(1);
  const [box, setBox] = useState<Box | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const cur = useRef<Extract<Op, { kind: 'stroke' }> | null>(null);
  const start = useRef<[number, number] | null>(null);
  const [finger, setFinger] = useFingerInk();

  useEffect(() => {
    const url = URL.createObjectURL(src);
    const img = new Image();
    img.onload = () => {
      base.current = img;
      scale.current = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
      setReady(true);
    };
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [src]);

  // 从原图重放所有操作
  useEffect(() => {
    const img = base.current;
    const out = cv.current;
    if (!ready || !img || !out) return;
    let c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale.current);
    c.height = Math.round(img.naturalHeight * scale.current);
    let ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    for (const op of ops) {
      if (op.kind === 'stroke') drawStroke(ctx, op);
      else {
        const n = document.createElement('canvas');
        n.width = op.w;
        n.height = op.h;
        n.getContext('2d')!.drawImage(c, op.x, op.y, op.w, op.h, 0, 0, op.w, op.h);
        c.width = c.height = 0;
        c = n;
        ctx = c.getContext('2d')!;
      }
    }
    out.width = c.width;
    out.height = c.height;
    out.getContext('2d')!.drawImage(c, 0, 0);
    c.width = c.height = 0;
  }, [ops, ready]);

  const pt = (e: PointerEvent): [number, number] => {
    const r = cv.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * cv.current!.width, ((e.clientY - r.top) / r.height) * cv.current!.height];
  };
  const norm = (p: [number, number]): [number, number] => [
    Math.max(0, Math.min(1000, (p[0] / cv.current!.width) * 1000)),
    Math.max(0, Math.min(1000, (p[1] / cv.current!.height) * 1000)),
  ];

  const down = (e: PointerEvent) => {
    // 裁剪框手指拖也行；画笔默认只认 Pencil，手掌碰到不画
    if (mode !== 'crop' && !inkAccepts(e, finger)) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const p = pt(e);
    if (mode === 'crop') {
      start.current = norm(p);
      setBox([...start.current, ...start.current] as Box);
      return;
    }
    const c = cv.current!;
    cur.current = { kind: 'stroke', w: Math.max(4, SIZES[size].k * Math.max(c.width, c.height)), pts: [p] };
    drawStroke(c.getContext('2d')!, cur.current);
  };
  const move = (e: PointerEvent) => {
    if (mode !== 'crop' && !inkAccepts(e, finger)) return;
    if (mode === 'crop') {
      if (!start.current) return;
      const [x, y] = norm(pt(e));
      const [x0, y0] = start.current;
      setBox([Math.min(x0, x), Math.min(y0, y), Math.max(x0, x), Math.max(y0, y)]);
      return;
    }
    const s = cur.current;
    if (!s) return;
    const p = pt(e);
    const ctx = cv.current!.getContext('2d')!;
    drawStroke(ctx, { kind: 'stroke', w: s.w, pts: [s.pts[s.pts.length - 1], p] });
    s.pts.push(p);
  };
  const up = () => {
    if (mode === 'crop') {
      start.current = null;
      setBox((b) => (b && b[2] - b[0] > 20 && b[3] - b[1] > 20 ? b : null));
      return;
    }
    const s = cur.current;
    cur.current = null;
    if (s) setOps((o) => [...o, s]);
  };

  const applyCrop = () => {
    const c = cv.current!;
    if (!box) return;
    const x = Math.round((box[0] / 1000) * c.width);
    const y = Math.round((box[1] / 1000) * c.height);
    const w = Math.max(1, Math.round(((box[2] - box[0]) / 1000) * c.width));
    const h = Math.max(1, Math.round(((box[3] - box[1]) / 1000) * c.height));
    setOps((o) => [...o, { kind: 'crop', x, y, w, h }]);
    setBox(null);
    setMode('erase');
  };

  const finish = () => {
    setBusy(true);
    const type = src.type === 'image/png' ? 'image/png' : 'image/jpeg';
    cv.current!.toBlob(
      (b) => {
        setBusy(false);
        if (b) onDone(b);
      },
      type,
      0.92,
    );
  };

  return (
    <div className="sheet-backdrop">
      <div className="sheet sheet-wide imged">
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <b>{title}</b>
          <span className="muted small">{mode === 'erase' ? '用白笔涂掉不要的字、批改痕迹' : '在图上拖出要保留的范围'}</span>
        </div>
        <div className="row wrap imged-tools">
          <div className="seg">
            <button className={mode === 'erase' ? 'on' : ''} onClick={() => (setMode('erase'), setBox(null))}>
              🖌 白笔
            </button>
            <button className={mode === 'crop' ? 'on' : ''} onClick={() => setMode('crop')}>
              ✂️ 裁剪
            </button>
          </div>
          {mode !== 'crop' && <FingerToggle finger={finger} setFinger={setFinger} />}
          {mode === 'erase' && (
            <div className="seg">
              {SIZES.map((s, i) => (
                <button key={s.name} className={size === i ? 'on' : ''} onClick={() => setSize(i)}>
                  <span className="dot" style={{ width: 6 + i * 6, height: 6 + i * 6 }} />
                  {s.name}
                </button>
              ))}
            </div>
          )}
          {mode === 'crop' && (
            <button className="primary" disabled={!box} onClick={applyCrop}>
              裁剪到这个范围
            </button>
          )}
          <button disabled={!ops.length} onClick={() => setOps((o) => o.slice(0, -1))}>
            ↶ 撤销
          </button>
          <button disabled={!ops.length} onClick={() => setOps([])}>
            还原
          </button>
        </div>
        <div className="imged-wrap">
          <div className="imged-stage">
            <canvas ref={cv} className={`imged-cv ${mode}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
            {mode === 'crop' && box && (
              <div className="imged-box" style={{ left: `${box[0] / 10}%`, top: `${box[1] / 10}%`, width: `${(box[2] - box[0]) / 10}%`, height: `${(box[3] - box[1]) / 10}%` }} />
            )}
          </div>
        </div>
        <div className="row wrap">
          <button className="primary" disabled={busy || !ready} onClick={finish}>
            完成
          </button>
          <button className="ghost" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}
