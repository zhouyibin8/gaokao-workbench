/**
 * 错解找茬：拿自己当时的错解（照片或文字），先自己用红笔圈出错的那一步，再对照 AI 诊断。
 * 找自己的错比重看正确解法记得牢。圈的笔迹不保存。
 */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useImageURL } from '../lib/mistakes';
import type { Mistake } from '../lib/types';
import { FigMd } from './QuestionView';

export function canSpot(m: Pick<Mistake, 'images' | 'myAnswerText' | 'diagnosis'>): boolean {
  return !!(m.images.mine || m.myAnswerText?.trim()) && !!m.diagnosis?.errorStep;
}

export default function SpotError({ m, onDone }: { m: Mistake; onDone?: () => void }) {
  const url = useImageURL(m.images.mine);
  const cv = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [inked, setInked] = useState(false);
  const [shown, setShown] = useState(false);

  // 照片画到画布上，红笔直接画在上面
  useEffect(() => {
    if (!url || !cv.current) return;
    const img = new Image();
    img.onload = () => {
      const c = cv.current!;
      const w = Math.min(img.naturalWidth, 1200);
      c.width = w;
      c.height = Math.round((img.naturalHeight / img.naturalWidth) * w);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    };
    img.src = url;
  }, [url]);

  const pos = (e: PointerEvent<HTMLCanvasElement>) => {
    const c = cv.current!;
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height] as const;
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch' && e.isPrimary === false) return;
    drawing.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const ctx = cv.current!.getContext('2d')!;
    ctx.strokeStyle = '#d0302f';
    ctx.lineWidth = Math.max(3, cv.current!.width / 260);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(...pos(e));
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = cv.current!.getContext('2d')!;
    ctx.lineTo(...pos(e));
    ctx.stroke();
    setInked(true);
  };
  const up = () => {
    drawing.current = false;
  };

  return (
    <div className="spot">
      <p className="small">
        <b>🔍 错解找茬</b>：这是你当时的做法。先自己找：{m.images.mine ? '用红笔圈出' : '想一想'}<b>第一处错误</b>在哪，再看 AI 的诊断对不对得上。
      </p>
      {m.images.mine ? (
        <canvas ref={cv} className="spot-canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="我的错解" />
      ) : (
        <div className="paper small">
          <FigMd text={m.myAnswerText || ''} />
        </div>
      )}
      {!shown ? (
        <button className="small" disabled={!!m.images.mine && !inked} onClick={() => setShown(true)}>
          {m.images.mine && !inked ? '先圈出来' : '找好了，看诊断'}
        </button>
      ) : (
        <div className="spot-ans small">
          <b>AI 诊断的第一处错误：</b>
          <FigMd text={m.diagnosis!.errorStep} inline />
          <p className="muted">对上了吗？没对上的话，看看是你没发现，还是 AI 看错了（AI 也会错）。</p>
          {onDone && (
            <button className="small" onClick={onDone}>
              好
            </button>
          )}
        </div>
      )}
    </div>
  );
}
