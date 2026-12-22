/**
 * 描红：拼错的词用浅灰大字铺在底下，用 Apple Pencil 照着描 3 遍（不识别，只数遍数）。
 * 描一遍点「这遍描完了」，清空再描下一遍。
 */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { FingerToggle, inkAccepts, useFingerInk } from './penGate';

export default function TracePad({ word, times = 3, onDone }: { word: string; times?: number; onDone: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const pts = useRef<[number, number][][]>([]);
  const cur = useRef<[number, number][] | null>(null);
  const [n, setN] = useState(0);
  const [inked, setInked] = useState(false);
  const [finger, setFinger] = useFingerInk();

  const W = 900;
  const H = 240;
  const draw = () => {
    const c = cv.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    // 四线三格
    ctx.strokeStyle = '#d7dde6';
    ctx.lineWidth = 1.5;
    for (const y of [50, 100, 150, 200]) {
      ctx.setLineDash(y === 150 ? [] : [6, 6]);
      ctx.beginPath();
      ctx.moveTo(20, y);
      ctx.lineTo(W - 20, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    // 浅灰底字：字号按长度缩，最多占满一行
    let size = 130;
    ctx.font = `${size}px "Comic Sans MS", "Chalkboard SE", "Marker Felt", cursive, sans-serif`;
    while (size > 40 && ctx.measureText(word).width > W - 80) {
      size -= 6;
      ctx.font = `${size}px "Comic Sans MS", "Chalkboard SE", "Marker Felt", cursive, sans-serif`;
    }
    ctx.fillStyle = '#e3e7ee';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(word, 40, 150);
    ctx.strokeStyle = '#1f5fd1';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of [...pts.current, ...(cur.current ? [cur.current] : [])]) {
      ctx.beginPath();
      s.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (s.length === 1) ctx.lineTo(s[0][0] + 0.1, s[0][1]);
      ctx.stroke();
    }
  };
  useEffect(draw, [word, n]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (e: PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!inkAccepts(e, finger)) return; // 默认只认 Pencil，手掌碰到不画
    e.currentTarget.setPointerCapture(e.pointerId);
    cur.current = [at(e)];
    draw();
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!cur.current || !inkAccepts(e, finger)) return;
    cur.current.push(at(e));
    draw();
  };
  const up = () => {
    if (cur.current) {
      pts.current.push(cur.current);
      setInked(true);
    }
    cur.current = null;
  };
  const next = () => {
    pts.current = [];
    setInked(false);
    const k = n + 1;
    setN(k);
    if (k >= times) onDone();
  };

  if (n >= times) return null;
  return (
    <div className="trace">
      <p className="small">
        ✍️ 照着描 {times} 遍：<b>{word}</b>（第 {n + 1} / {times} 遍）
      </p>
      <canvas ref={cv} width={W} height={H} className="trace-cv" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="描红" />
      <div className="row">
        <button className="primary small" disabled={!inked} onClick={next}>
          {n + 1 < times ? '这遍描完了' : '描完了'}
        </button>
        <FingerToggle finger={finger} setFinger={setFinger} />
        <button
          className="ghost small"
          disabled={!inked}
          onClick={() => {
            pts.current = [];
            setInked(false);
            draw();
          }}
        >
          重描这遍
        </button>
      </div>
    </div>
  );
}
