/**
 * 笔迹渲染：Apple Pencil 的压力 → 粗细变化，起笔收笔有尖，线条平滑（像 GoodNotes 的钢笔）。
 * 用 perfect-freehand 把一串点算成一圈轮廓再填充；没有压力的输入（鼠标、手指）按速度模拟。
 */
import { getStroke } from 'perfect-freehand';

export type InkPt = [number, number, number?];

export interface PenStyle {
  size: number;
  /** 有真实压力（Pencil）就不按速度模拟 */
  pressure?: boolean;
  /** 收笔（笔已经抬起）：尾巴收尖 */
  done?: boolean;
}

/** 一笔的轮廓（点列） */
export function penOutline(pts: InkPt[], { size, pressure = true, done = true }: PenStyle): number[][] {
  return getStroke(
    pts.map(([x, y, p]) => [x, y, p ?? 0.5]),
    {
      size,
      thinning: pressure ? 0.62 : 0.45,
      smoothing: 0.55,
      streamline: 0.42,
      easing: (t) => Math.sin((t * Math.PI) / 2),
      simulatePressure: !pressure,
      start: { taper: Math.min(size * 2.2, 14), cap: true },
      end: { taper: done ? Math.min(size * 2.2, 14) : 0, cap: true },
      last: done,
    },
  );
}

/** 轮廓 → 平滑路径（相邻点中点做二次贝塞尔） */
export function outlinePath(o: number[][]): Path2D {
  const p = new Path2D();
  if (!o.length) return p;
  p.moveTo(o[0][0], o[0][1]);
  for (let i = 0; i < o.length; i++) {
    const [x0, y0] = o[i];
    const [x1, y1] = o[(i + 1) % o.length];
    p.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  p.closePath();
  return p;
}

/** 画一笔钢笔 */
export function fillPen(ctx: CanvasRenderingContext2D, pts: InkPt[], color: string, style: PenStyle): void {
  if (!pts.length) return;
  ctx.fillStyle = color;
  ctx.fill(outlinePath(penOutline(pts, style)));
}

/** 画一笔荧光笔：粗细不变、半透明、整笔一次画完（重叠处不叠深） */
export function strokeMarker(ctx: CanvasRenderingContext2D, pts: InkPt[], color: string, width: number, alpha = 0.38): void {
  if (!pts.length) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  if (pts.length === 1) ctx.lineTo(pts[0][0] + 0.1, pts[0][1]);
  ctx.stroke();
  ctx.restore();
}

/** 点到折线的最近距离（橡皮用） */
export function nearStroke(pts: InkPt[], x: number, y: number, r: number): boolean {
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[Math.min(i + 1, pts.length - 1)];
    const dx = bx - ax;
    const dy = by - ay;
    const L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
    if (Math.hypot(ax + t * dx - x, ay + t * dy - y) <= r) return true;
  }
  return false;
}
