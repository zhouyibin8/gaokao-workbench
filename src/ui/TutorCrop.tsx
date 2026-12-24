import { useRef, useState, type PointerEvent } from 'react';

type Point = [number, number];
function point(event: PointerEvent<HTMLImageElement>): Point {
  const r = event.currentTarget.getBoundingClientRect();
  const clamp = (n: number) => Math.round(1000 * Math.max(0, Math.min(1, n)));
  return [clamp((event.clientX - r.left) / r.width), clamp((event.clientY - r.top) / r.height)];
}
function corners([x, y]: Point, [a, b]: Point): Point[] {
  return [
    [x, y],
    [a, y],
    [a, b],
    [x, b],
  ];
}

// Draw the clipped region at source resolution. The crop stays in memory until sent or cleared.
function raster(image: HTMLImageElement, path: Point[]) {
  const pixels = path.map(([x, y]) => [(x * image.naturalWidth) / 1000, (y * image.naturalHeight) / 1000]);
  const xs = pixels.map((p) => p[0]),
    ys = pixels.map((p) => p[1]);
  const left = Math.floor(Math.min(...xs)),
    top = Math.floor(Math.min(...ys));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(Math.max(...xs)) - left;
  canvas.height = Math.ceil(Math.max(...ys)) - top;
  if (canvas.width < 3 || canvas.height < 3 || pixels.length < 3) return '';
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(-left, -top);
  ctx.beginPath();
  for (const [x, y] of pixels) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(image, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.92);
}

export default function TutorCrop({ url, onCrop }: { url: string; onCrop: (data: string) => void }) {
  const [free, setFree] = useState(false);
  const [outline, setOutline] = useState<Point[]>([]);
  const stroke = useRef<{ id: number; path: Point[] }>();
  const [warning, warn] = useState('');
  const reset = () => {
    stroke.current = undefined;
    setOutline([]);
  };
  function trace(e: PointerEvent<HTMLImageElement>, end = false) {
    const current = stroke.current;
    if (!current || current.id !== e.pointerId) return;
    const p = point(e);
    if (free) current.path.push(p);
    const polygon = free ? current.path : corners(current.path[0], p);
    if (!end) {
      setOutline([...polygon]);
      return;
    }
    try {
      const data = raster(e.currentTarget, polygon);
      if (data.startsWith('data:image/')) onCrop(data);
      else warn('选区过小，请重新圈选');
    } catch {
      warn('无法截取选区，请重新选择图片');
    }
    reset();
  }
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={free}
          onChange={(e) => {
            setFree(e.target.checked);
            reset();
            onCrop('');
            warn('');
          }}
        />
        自由圈选（松笔闭合）
      </label>
      <div style={{ position: 'relative' }}>
        <img
          src={url}
          draggable={false}
          alt="拖动框选"
          style={{ display: 'block', width: '100%', touchAction: 'none', userSelect: 'none', WebkitTouchCallout: 'none' }}
          onPointerDown={(e) => {
            if (stroke.current || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            stroke.current = { id: e.pointerId, path: [point(e)] };
            onCrop('');
            warn('');
          }}
          onPointerMove={(e) => trace(e)}
          onPointerUp={(e) => trace(e, true)}
          onLostPointerCapture={(e) => {
            if (stroke.current?.id === e.pointerId) reset();
          }}
        />
        <svg
          aria-hidden="true"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
        >
          <polygon points={outline.join(' ')} vectorEffect="non-scaling-stroke" stroke="#1263bc" strokeWidth={2} fill="#1263bc24" />
        </svg>
      </div>
      {warning && <small role="alert">{warning}</small>}
    </>
  );
}
