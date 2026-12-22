/**
 * 轻量图表（纯 SVG，不引第三方库），按 dataviz 规范：
 * 细线 2px、圆点 ≥8px 带 2px 白环、发丝网格、虚线参考线带名称和数值、
 * 十字准线 + 提示框（键盘左右键同样可用）、只标末端值、每张图都有表格可看。
 * 只有浅色主题（应用本身没有深色模式）。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export const VIZ = {
  surface: '#ffffff',
  ink: '#191919',
  ink2: '#666666',
  grid: '#e7e7e7',
  s1: '#257de0',
  s2: '#f47230',
  good: '#0aac23',
  critical: '#dc3c3d',
};

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref as React.RefObject<T>, w];
}

/** 好看的刻度：min..max 之间 3–6 个整齐数 */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

export interface LinePoint {
  id: string;
  label: string;
  sub?: string;
  y: number;
  raw?: string;
}

export function LineChart({
  points,
  domain,
  invert = false,
  format,
  reference,
  height = 220,
  title,
  onPick,
  name1,
  series2,
}: {
  points: LinePoint[];
  /** 有第二条线时：第一条的名称（图例和末端标签用） */
  name1?: string;
  /** 第二条线（同单位、同一根 y 轴），和 points 一一对应，没有值填 null */
  series2?: { name: string; ys: (number | null)[] };
  /** y 轴范围；不填按数据自动 */
  domain?: [number, number];
  /** 名次：小的在上 */
  invert?: boolean;
  format: (y: number) => string;
  reference?: { y: number; label: string };
  height?: number;
  title: string;
  onPick?: (id: string) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const M = { l: 44, r: 70, t: 12, b: 34 };
  const W = Math.max(width, 240);
  const H = height;
  const ys2 = series2 ? (series2.ys.filter((v) => v != null) as number[]) : [];
  const ys = points.map((p) => p.y).concat(reference ? [reference.y] : [], ys2);
  const [lo, hi] = useMemo(() => {
    if (domain) return domain;
    const mn = Math.min(...ys);
    const mx = Math.max(...ys);
    const pad = (mx - mn || Math.abs(mx) || 1) * 0.15;
    return [invert ? Math.max(1, Math.floor(mn - pad)) : mn - pad, mx + pad];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domain, invert, ys.join(',')]);
  const ticks = niceTicks(lo, hi, 4).filter((t) => t >= lo - 1e-9 && t <= hi + 1e-9);
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const x = (i: number) => M.l + (points.length <= 1 ? iw / 2 : (i * iw) / (points.length - 1));
  const y = (v: number) => (invert ? M.t + ((v - lo) / (hi - lo)) * ih : M.t + ih - ((v - lo) / (hi - lo)) * ih);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
  let pen = false;
  const path2 = series2
    ? series2.ys
        .map((v, i) => {
          if (v == null) return ((pen = false), '');
          const c = `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
          pen = true;
          return c;
        })
        .join('')
    : '';
  const last2 = series2 ? series2.ys.map((v, i) => (v == null ? -1 : i)).reduce((a, b) => Math.max(a, b), -1) : -1;
  // 两条线末端标签太近就错开
  const endY1 = points.length ? y(points[points.length - 1].y) : 0;
  const endY2raw = last2 >= 0 ? y(series2!.ys[last2]!) : 0;
  // 参考线的名称和末端值挨得太近就错开
  const refY = reference ? y(reference.y) : 0;
  const refLabelY = reference && points.length && Math.abs(refY - endY1) < 14 ? endY1 + (refY >= endY1 ? 14 : -14) : refY;
  const endY2 = last2 === points.length - 1 && Math.abs(endY2raw - endY1) < 14 ? endY1 + (endY2raw >= endY1 ? 14 : -14) : endY2raw;
  const last = points.length - 1;
  // x 轴标签：放得下才全标，否则只标首尾和悬停的（悬停时首尾让位，避免重叠）
  const roomy = points.length <= 1 || iw / (points.length - 1) >= 76;
  const showX = (i: number) => (roomy ? true : hover === null ? i === 0 || i === last : false);

  const nearest = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const px = clientX - r.left;
    let best = 0;
    for (let i = 0; i < points.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    return best;
  };
  const h = hover ?? null;

  if (!points.length) return <p className="muted small">还没有数据。</p>;
  return (
    <div
      className="viz"
      ref={ref}
      tabIndex={0}
      role="img"
      aria-label={`${title}：${points.map((p) => `${p.label} ${format(p.y)}`).join('，')}`}
      onPointerMove={(e) => setHover(nearest(e.clientX))}
      onPointerLeave={() => setHover(null)}
      onClick={(e) => onPick && points.length && onPick(points[nearest(e.clientX)].id)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') setHover((v) => Math.min(last, (v ?? -1) + 1));
        else if (e.key === 'ArrowLeft') setHover((v) => Math.max(0, (v ?? last + 1) - 1));
        else if (e.key === 'Escape') setHover(null);
      }}
      onBlur={() => setHover(null)}
    >
      {series2 && (
        <div className="viz-legend small">
          <span>
            <i style={{ background: VIZ.s1 }} />
            {name1}
          </span>
          <span>
            <i style={{ background: VIZ.s2 }} />
            {series2.name}
          </span>
        </div>
      )}
      {width > 0 && (
        <svg width={W} height={H} aria-hidden>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} stroke={VIZ.grid} strokeWidth={1} />
              <text x={M.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="viz-tick">
                {format(t)}
              </text>
            </g>
          ))}
          {reference && (
            <g>
              <line x1={M.l} x2={W - M.r} y1={y(reference.y)} y2={y(reference.y)} stroke={VIZ.ink2} strokeWidth={1.5} strokeDasharray="6 4" />
              <text x={W - M.r + 6} y={refLabelY} dy="0.32em" className="viz-tick">
                {reference.label}
              </text>
            </g>
          )}
          {points.length > 1 && <path d={path} fill="none" stroke={VIZ.s1} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
          {path2 && <path d={path2} fill="none" stroke={VIZ.s2} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
          {series2?.ys.map((v, i) => (v == null ? null : <circle key={'b' + i} cx={x(i)} cy={y(v)} r={h === i ? 5.5 : 4} fill={VIZ.s2} stroke={VIZ.surface} strokeWidth={2} />))}
          {h !== null && <line x1={x(h)} x2={x(h)} y1={M.t} y2={M.t + ih} stroke={VIZ.ink2} strokeWidth={1} />}
          {points.map((p, i) => (
            <circle key={p.id} cx={x(i)} cy={y(p.y)} r={h === i ? 5.5 : 4} fill={VIZ.s1} stroke={VIZ.surface} strokeWidth={2} />
          ))}
          {/* 末端值 */}
          <text x={x(last) + 9} y={endY1} dy="0.32em" className="viz-end">
            {format(points[last].y)}
            {series2 && name1 ? ` ${name1}` : ''}
          </text>
          {last2 >= 0 && (
            <text x={x(last2) + 9} y={endY2} dy="0.32em" className="viz-end">
              {format(series2!.ys[last2]!)} {series2!.name}
            </text>
          )}
          {points.map((p, i) =>
            showX(i) || h === i ? (
              <text key={p.id} x={x(i)} y={H - 10} textAnchor={points.length > 1 && i === 0 ? 'start' : i === last && points.length > 1 ? 'end' : 'middle'} className="viz-tick">
                {p.label.length > 8 ? p.label.slice(0, 8) + '…' : p.label}
              </text>
            ) : null,
          )}
        </svg>
      )}
      {h !== null && width > 0 && (
        <div className="viz-tip" style={{ left: Math.min(Math.max(x(h) - 70, 0), W - 150), top: Math.max(0, y(points[h].y) - 64) }}>
          <b>{format(points[h].y)}</b>
          {series2 && name1 ? ` ${name1}` : ''}
          {points[h].raw && <span> · {points[h].raw}</span>}
          {series2 && series2.ys[h] != null && (
            <div>
              <b>{format(series2.ys[h]!)}</b> {series2.name}
            </div>
          )}
          <div className="muted">
            {points[h].label}
            {points[h].sub ? ` · ${points[h].sub}` : ''}
          </div>
        </div>
      )}
    </div>
  );
}

/** 横向条形：每条 ≤ 20px，圆角数据端，数值在末端；hover / focus 显示详情 */
export function HBars({ rows, format, max, onPick }: { rows: { key: string; label: ReactNode; value: number; detail?: string; color?: string }[]; format: (v: number) => string; max?: number; onPick?: (key: string) => void }) {
  const mx = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="hbars">
      {rows.map((r) => (
        <button key={r.key} type="button" className="hbar" title={r.detail} onClick={() => onPick?.(r.key)} disabled={!onPick}>
          <span className="hbar-l">{r.label}</span>
          <span className="hbar-track">
            <span className="hbar-fill" style={{ width: `calc((100% - 56px) * ${r.value / mx})`, background: r.color || VIZ.s1 }} />
            <span className="hbar-v">{format(r.value)}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** 指标卡：标签 · 数值 · 变化（▲/▼ + 文字，颜色按方向好坏） */
export function StatTile({ label, value, delta, deltaGood, note }: { label: string; value: string; delta?: string; deltaGood?: boolean | null; note?: string }) {
  return (
    <div className="stat">
      <div className="stat-l">{label}</div>
      <div className="stat-v">{value}</div>
      {delta && (
        <div className={`stat-d ${deltaGood === true ? 'up' : deltaGood === false ? 'down' : ''}`}>
          {deltaGood === true ? '▲ ' : deltaGood === false ? '▼ ' : ''}
          {delta}
        </div>
      )}
      {note && <div className="stat-n">{note}</div>}
    </div>
  );
}

/** 每张图配一个可以展开的表格（不靠颜色和悬停也能读到每个值） */
export function TableView({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="viz-table">
      <summary>看表格</summary>
      <div className="tbl-wrap">
        <table className="tbl small">
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={typeof c === 'number' ? 'num' : ''}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
