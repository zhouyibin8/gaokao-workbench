/** 拍完照先裁剪：拖四个角或整个框，可以旋转 90°。 */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { cropBlob, rotateBlob, type Box } from '../lib/imageproc';

type Mode = { kind: 'move'; start: [number, number]; box: Box } | { kind: 'corner'; c: 0 | 1 | 2 | 3 } | { kind: 'new'; start: [number, number] };

export default function PhotoCropper({ src, title = '裁剪照片', onDone, onCancel }: { src: Blob; title?: string; onDone: (b: Blob) => void; onCancel: () => void }) {
  const [blob, setBlob] = useState(src);
  const [url, setUrl] = useState('');
  const [box, setBox] = useState<Box>([30, 30, 970, 970]);
  const [busy, setBusy] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const mode = useRef<Mode | null>(null);

  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  const pt = (e: PointerEvent): [number, number] => {
    const r = stage.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(1000, ((e.clientX - r.left) / r.width) * 1000)), Math.max(0, Math.min(1000, ((e.clientY - r.top) / r.height) * 1000))];
  };
  const down = (e: PointerEvent) => {
    stage.current!.setPointerCapture(e.pointerId);
    const [x, y] = pt(e);
    const r = stage.current!.getBoundingClientRect();
    const tolX = (36 / r.width) * 1000;
    const tolY = (36 / r.height) * 1000;
    const corners: [number, number][] = [
      [box[0], box[1]],
      [box[2], box[1]],
      [box[2], box[3]],
      [box[0], box[3]],
    ];
    const c = corners.findIndex(([cx, cy]) => Math.abs(cx - x) < tolX && Math.abs(cy - y) < tolY);
    if (c >= 0) mode.current = { kind: 'corner', c: c as 0 | 1 | 2 | 3 };
    else if (x > box[0] && x < box[2] && y > box[1] && y < box[3]) mode.current = { kind: 'move', start: [x, y], box };
    else mode.current = { kind: 'new', start: [x, y] };
  };
  const move = (e: PointerEvent) => {
    const m = mode.current;
    if (!m) return;
    const [x, y] = pt(e);
    if (m.kind === 'move') {
      const dx = Math.max(-m.box[0], Math.min(1000 - m.box[2], x - m.start[0]));
      const dy = Math.max(-m.box[1], Math.min(1000 - m.box[3], y - m.start[1]));
      setBox([m.box[0] + dx, m.box[1] + dy, m.box[2] + dx, m.box[3] + dy]);
    } else if (m.kind === 'new') {
      setBox([Math.min(m.start[0], x), Math.min(m.start[1], y), Math.max(m.start[0], x), Math.max(m.start[1], y)]);
    } else {
      setBox((b) => {
        const n = [...b] as Box;
        if (m.c === 0 || m.c === 3) n[0] = Math.min(x, b[2] - 30);
        if (m.c === 1 || m.c === 2) n[2] = Math.max(x, b[0] + 30);
        if (m.c === 0 || m.c === 1) n[1] = Math.min(y, b[3] - 30);
        if (m.c === 2 || m.c === 3) n[3] = Math.max(y, b[1] + 30);
        return n;
      });
    }
  };
  const up = () => {
    mode.current = null;
    setBox((b) => (b[2] - b[0] < 30 || b[3] - b[1] < 30 ? [30, 30, 970, 970] : b));
  };

  const rotate = async () => {
    setBusy(true);
    setBlob(await rotateBlob(blob, 1));
    setBox([30, 30, 970, 970]);
    setBusy(false);
  };
  const finish = async (whole: boolean) => {
    setBusy(true);
    try {
      const full = box[0] <= 2 && box[1] <= 2 && box[2] >= 998 && box[3] >= 998;
      onDone(whole || full ? blob : await cropBlob(blob, box.map(Math.round) as Box));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet-backdrop">
      <div className="sheet sheet-wide">
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <b>{title}</b>
          <span className="muted small">拖四个角调整，拖框内移动，框外拖动重新框</span>
        </div>
        <div className="crop-wrap">
          <div className="crop-stage" ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
            {url && <img src={url} alt="照片" draggable={false} />}
            <div className="crop-shade" style={{ clipPath: `polygon(0 0,100% 0,100% 100%,0 100%,0 0,${box[0] / 10}% ${box[1] / 10}%,${box[0] / 10}% ${box[3] / 10}%,${box[2] / 10}% ${box[3] / 10}%,${box[2] / 10}% ${box[1] / 10}%,${box[0] / 10}% ${box[1] / 10}%)` }} />
            <div className="crop-box" style={{ left: `${box[0] / 10}%`, top: `${box[1] / 10}%`, width: `${(box[2] - box[0]) / 10}%`, height: `${(box[3] - box[1]) / 10}%` }}>
              <i className="h tl" />
              <i className="h tr" />
              <i className="h br" />
              <i className="h bl" />
            </div>
          </div>
        </div>
        <div className="row wrap">
          <button className="primary" disabled={busy} onClick={() => finish(false)}>
            用这个范围
          </button>
          <button disabled={busy} onClick={rotate}>
            ↻ 旋转
          </button>
          <button disabled={busy} onClick={() => finish(true)}>
            不裁剪
          </button>
          <button className="ghost" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}
