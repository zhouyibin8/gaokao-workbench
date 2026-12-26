/**
 * 草稿纸：任何页面点右下角「✏️ 草稿」，整个界面定住，盖上一层透明的纸，直接在原题上打草稿。
 * - 只认 Apple Pencil（电脑上的鼠标也行）：手指、手掌碰到不出笔迹，也点不到下面的页面，不会误触。
 * - 两指点一下撤销，三指点一下重做（像 GoodNotes）；笔落下时手掌的触摸一律忽略。
 * - 笔迹按 Pencil 压力变粗细、起笔收笔带笔锋（lib/ink.ts）。
 * - 「完成」后页面又能滚动、能点，草稿留在原题上跟着页面走；换页面或点「清掉」才没。只在这一屏，不保存。
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent, type RefObject } from 'react';
import { fillPen, nearStroke, strokeMarker, type InkPt } from '../lib/ink';

import type { DraftStroke as DStroke } from '../lib/noteInk';

interface Scope {
  anchor: RefObject<HTMLElement>;
  saved?: DStroke[];
  otherLayout: boolean;
  onSave: (strokes: DStroke[], deleteAll?: boolean) => Promise<void>;
}
const noStrokes: DStroke[] = [];

const COLORS = [
  { c: '#1f2328', name: '黑' },
  { c: '#1d4ed8', name: '蓝' },
  { c: '#d23a3a', name: '红' },
  { c: '#15803d', name: '绿' },
];
const SIZES = [
  { s: 2, name: '细' },
  { s: 3, name: '中' },
  { s: 4.6, name: '粗' },
];
const HL = { color: '#ffd84a', size: 18 };
const PREF = 'draftPen';

type Tool = 'pen' | 'hl' | 'eraser';

/**
 * 工具条按钮：抬笔 / 抬手指就生效。草稿时页面拦掉了 touchmove，Pencil 点按钮常带一点点移动，Safari 就不发 click 了。
 * 键盘回车 / 空格触发的 click（detail = 0）照常。
 */
function press(fn: () => void) {
  return {
    onPointerUp: (e: RPointerEvent<HTMLButtonElement>) => {
      if (e.currentTarget.disabled) return;
      e.preventDefault();
      fn();
    },
    onClick: (e: { detail: number }) => {
      if (e.detail === 0) fn();
    },
  };
}

export default function DraftPaper({ route, scope }: { route: string; scope?: Scope }) {
  const [on, setOn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const saved = scope?.saved ?? noStrokes;
  // 工具条在上面还是下面（挡住题目时换个位置），记住
  const [atBottom, setAtBottom] = useState(() => localStorage.getItem('draftBarBottom') === '1');
  const [tool, setTool] = useState<Tool>('pen');
  const [pen, setPen] = useState<{ color: string; size: number }>(() => {
    try {
      return { color: COLORS[0].c, size: SIZES[1].s, ...JSON.parse(localStorage.getItem(PREF) || '{}') };
    } catch {
      return { color: COLORS[0].c, size: SIZES[1].s };
    }
  });
  const [, setVer] = useState(0); // 笔迹存在 ref 里，变了刷新一下按钮
  const bump = () => setVer((v) => v + 1);
  const strokes = useRef<DStroke[]>([]);
  const undoStack = useRef<DStroke[][]>([]);
  const redoStack = useRef<DStroke[][]>([]);
  const base = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const cur = useRef<DStroke | null>(null);
  const erasing = useRef(false);
  const penDown = useRef(false);
  const raf = useRef(0);
  const touches = useRef(new Map<number, { x: number; y: number; t: number; moved: boolean }>());
  const tap = useRef<{ n: number; t: number; bad: boolean } | null>(null);

  useEffect(() => localStorage.setItem(PREF, JSON.stringify(pen)), [pen]);
  const count = strokes.current.length;

  const fitCanvas = (c: HTMLCanvasElement | null) => {
    if (!c) return null;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = window.innerWidth;
    const H = window.innerHeight;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    // CSS 尺寸也按像素写死：iPad Safari 的 100vh 比可见区域高，画布会被竖着拉伸，写完的字看起来往下挪
    if (c.style.width !== `${W}px` || c.style.height !== `${H}px`) {
      c.style.width = `${W}px`;
      c.style.height = `${H}px`;
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const bounds = scopeRef.current?.anchor.current?.getBoundingClientRect();
    if (bounds) {
      c.style.clipPath = 'inset(' + [bounds.top, W - bounds.right, H - bounds.bottom, bounds.left]
        .map(value => Math.max(0, value) + 'px').join(' ') + ')';
    }
    ctx.setTransform(dpr, 0, 0, dpr, (bounds?.left ?? -window.scrollX) * dpr, (bounds?.top ?? -window.scrollY) * dpr);
    return ctx;
  };
  const paintOne = (ctx: CanvasRenderingContext2D, s: DStroke, done: boolean) => {
    if (s.tool === 'hl') strokeMarker(ctx, s.pts, s.color, s.size, 0.4);
    else fillPen(ctx, s.pts, s.color, { size: s.size, pressure: s.pressure, done });
  };
  const drawBase = useCallback(() => {
    const ctx = fitCanvas(base.current);
    if (!ctx) return;
    for (const s of strokes.current) paintOne(ctx, s, true);
  }, []);
  const drawLive = () => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const ctx = fitCanvas(live.current);
      if (ctx && cur.current) paintOne(ctx, cur.current, false);
    });
  };

  const setAll = (next: DStroke[], record = true) => {
    if (record) {
      undoStack.current.push(strokes.current);
      if (undoStack.current.length > 200) undoStack.current.shift();
      redoStack.current = [];
    }
    strokes.current = next;
    bump();
    drawBase();
  };
  const undo = () => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    redoStack.current.push(strokes.current);
    setAll(prev, false);
  };
  const redo = () => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(strokes.current);
    setAll(next, false);
  };
  const clear = () => strokes.current.length && setAll([]);

  // 换页面：草稿清掉、退出
  useEffect(() => {
    strokes.current = saved;
    undoStack.current = [];
    redoStack.current = [];
    bump();
    setOn(false);
    drawBase();
  }, [route, drawBase, saved]);

  const finish = async () => {
    if (!scope) return setOn(false);
    setSaving(true);
    setNotice('');
    try {
      await scope.onSave(strokes.current);
      setOn(false);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  // 页面滚动 / 转屏：草稿跟着原题走
  useEffect(() => {
    const f = () => drawBase();
    window.addEventListener('scroll', f, { passive: true });
    window.addEventListener('resize', f);
    return () => {
      window.removeEventListener('scroll', f);
      window.removeEventListener('resize', f);
    };
  }, [drawBase]);

  // 打草稿时把整个界面定住：不滚动、不缩放、不选字、不弹放大镜
  useEffect(() => {
    if (!on) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = 'hidden';
    document.body.classList.add('drafting');
    const stop = (e: Event) => e.preventDefault();
    const opts = { passive: false } as AddEventListenerOptions;
    document.addEventListener('touchmove', stop, opts);
    document.addEventListener('wheel', stop, opts);
    document.addEventListener('gesturestart', stop, opts);
    document.addEventListener('selectstart', stop);
    document.addEventListener('contextmenu', stop);
    drawBase();
    return () => {
      html.style.overflow = prev;
      document.body.classList.remove('drafting');
      document.removeEventListener('touchmove', stop, opts);
      document.removeEventListener('wheel', stop, opts);
      document.removeEventListener('gesturestart', stop, opts);
      document.removeEventListener('selectstart', stop);
      document.removeEventListener('contextmenu', stop);
      fitCanvas(live.current);
    };
  }, [on, drawBase]);

  const pt = (e: PointerEvent | RPointerEvent): InkPt => {
    const bounds = scope?.anchor.current?.getBoundingClientRect();
    return [e.clientX - (bounds?.left ?? -window.scrollX), e.clientY - (bounds?.top ?? -window.scrollY), e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5];
  };
  const isPen = (e: RPointerEvent) => e.pointerType === 'pen' || e.pointerType === 'mouse';
  const eraseAt = ([x, y]: InkPt) => {
    const left = strokes.current.filter((s) => !nearStroke(s.pts, x, y, 10 + s.size / 2));
    if (left.length !== strokes.current.length) {
      strokes.current = left;
      bump();
      drawBase();
    }
  };

  const down = (e: RPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (isPen(e)) {
      const bounds = scope?.anchor.current?.getBoundingClientRect();
      if (saving || bounds && (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom)) return;
      // 笔落下：手掌的触摸全部作废
      penDown.current = true;
      touches.current.clear();
      tap.current = null;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* 指针已经没了 */
      }
      if (tool === 'eraser') {
        undoStack.current.push(strokes.current);
        redoStack.current = [];
        erasing.current = true;
        eraseAt(pt(e));
        return;
      }
      cur.current = tool === 'hl' ? { tool: 'hl', color: HL.color, size: HL.size, pts: [pt(e)], pressure: false } : { tool: 'pen', color: pen.color, size: pen.size, pts: [pt(e)], pressure: e.pointerType === 'pen' };
      drawLive();
      return;
    }
    // 手指：不画，只认两指 / 三指轻点（撤销 / 重做）；大面积接触（手掌）直接忽略
    if (penDown.current || (e.width || 0) > 45) {
      if (tap.current) tap.current.bad = true;
      return;
    }
    const now = performance.now();
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY, t: now, moved: false });
    if (!tap.current || now - tap.current.t > 300) tap.current = { n: 0, t: now, bad: false };
    tap.current.n = Math.max(tap.current.n, touches.current.size);
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    if (isPen(e)) {
      if (e.pointerType === 'pen' && e.buttons === 0) return; // Pencil 悬停，不是在写
      if (erasing.current) return eraseAt(pt(e));
      if (!cur.current) return;
      const evs = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() || [];
      if (evs.length > 1) for (const ce of evs) cur.current.pts.push(pt(ce));
      else cur.current.pts.push(pt(e));
      drawLive();
      return;
    }
    const t = touches.current.get(e.pointerId);
    if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) > 14) {
      t.moved = true;
      if (tap.current) tap.current.bad = true;
    }
  };
  const up = (e: RPointerEvent<HTMLDivElement>) => {
    if (isPen(e)) {
      penDown.current = false;
      if (erasing.current) {
        erasing.current = false;
        // 什么也没擦掉：撤销栈里那一格不要
        if (undoStack.current[undoStack.current.length - 1]?.length === strokes.current.length) undoStack.current.pop();
        return;
      }
      const s = cur.current;
      cur.current = null;
      fitCanvas(live.current);
      if (s) setAll([...strokes.current, s]);
      return;
    }
    if (!touches.current.delete(e.pointerId)) return;
    const tp = tap.current;
    if (touches.current.size === 0 && tp && !tp.bad && performance.now() - tp.t < 350) {
      if (tp.n === 2) undo();
      else if (tp.n === 3) redo();
    }
    if (touches.current.size === 0) tap.current = null;
  };
  const cancel = (e: RPointerEvent<HTMLDivElement>) => {
    if (isPen(e)) {
      penDown.current = false;
      erasing.current = false;
      const s = cur.current;
      cur.current = null;
      fitCanvas(live.current);
      if (s && s.pts.length > 2) setAll([...strokes.current, s]);
      return;
    }
    touches.current.delete(e.pointerId);
    tap.current = null;
  };

  return (
    <>
      <canvas ref={base} className={`draft-canvas no-print ${on ? 'on' : ''}`} aria-hidden />
      {on && (
        <div className="draft-layer no-print" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} data-testid="draft-layer">
          <canvas ref={live} className="draft-live" aria-hidden />
        </div>
      )}
      {on ? (
        <div className={`draft-bar no-print ${atBottom ? 'bottom' : ''}`} role="toolbar" aria-label="草稿纸工具">
          <button className={tool === 'pen' ? 'on' : ''} {...press(() => setTool('pen'))} aria-pressed={tool === 'pen'} title="钢笔">
            ✒️
          </button>
          {COLORS.map((c) => (
            <button
              key={c.c}
              className={`draft-color ${tool === 'pen' && pen.color === c.c ? 'on' : ''}`}
              {...press(() => (setPen({ ...pen, color: c.c }), setTool('pen')))}
              aria-label={`${c.name}色`}
              title={`${c.name}色`}
            >
              <span style={{ background: c.c }} />
            </button>
          ))}
          {SIZES.map((z) => (
            <button
              key={z.s}
              className={`draft-size ${tool === 'pen' && pen.size === z.s ? 'on' : ''}`}
              {...press(() => (setPen({ ...pen, size: z.s }), setTool('pen')))}
              aria-label={`${z.name}笔`}
              title={`${z.name}笔`}
            >
              <span style={{ width: z.s * 2.2, height: z.s * 2.2 }} />
            </button>
          ))}
          <span className="draft-sep" />
          <button className={tool === 'hl' ? 'on' : ''} {...press(() => setTool('hl'))} aria-pressed={tool === 'hl'} title="荧光笔">
            🖍️
          </button>
          <button className={tool === 'eraser' ? 'on' : ''} {...press(() => setTool('eraser'))} aria-pressed={tool === 'eraser'} title="橡皮（擦掉整笔）">
            🧽
          </button>
          <span className="draft-sep" />
          <button {...press(undo)} disabled={!undoStack.current.length} title="撤销（两指点一下）" aria-label="撤销">
            ↶
          </button>
          <button {...press(redo)} disabled={!redoStack.current.length} title="重做（三指点一下）" aria-label="重做">
            ↷
          </button>
          <button {...press(clear)} disabled={!count} title="清空草稿">
            清空
          </button>
          <button
            className="draft-move"
            {...press(() => {
              localStorage.setItem('draftBarBottom', atBottom ? '0' : '1');
              setAtBottom(!atBottom);
            })}
            title={atBottom ? '工具条放到上面' : '工具条放到下面'}
            aria-label="挪工具条"
          >
            ⇅
          </button>
          {scope && <button disabled={saving} {...press(() => {
            setAll(saved, false);
            undoStack.current = [];
            redoStack.current = [];
            setOn(false);
          })}>取消改动</button>}
          <button className="primary" disabled={saving} {...press(finish)}>
            {scope ? '保存批注' : '完成'}
          </button>
        </div>
      ) : scope ? (
        <div className="row wrap no-print note-ink-controls">
          <button type="button" className="small" onClick={() => { setNotice(''); setOn(true); }}>在原文上批注</button>
          {(count > 0 || scope.otherLayout) && <button type="button" className="small ghost" disabled={saving} onClick={async () => {
            if (!confirm('删除这篇笔记的原文批注？')) return;
            setSaving(true);
            try { await scope.onSave([], true); } catch (e) { setNotice(String(e)); }
            finally { setSaving(false); }
          }}>删除原文批注</button>}
          {scope.otherLayout && <span className="small muted">当前版式不同，已有批注在原版式显示。</span>}
        </div>
      ) : (
        <div className="draft-fab-wrap no-print">
          {count > 0 && (
            <button className="draft-fab draft-clear" {...press(() => setAll([]))} title="清掉这一页的草稿">
              清掉草稿
            </button>
          )}
          <button className="draft-fab" {...press(() => setOn(true))} title="在这一页上打草稿（只认 Apple Pencil）">
            ✏️ 草稿
          </button>
        </div>
      )}
      {notice && <span className="small no-print" role="status">{notice}</span>}
    </>
  );
}
