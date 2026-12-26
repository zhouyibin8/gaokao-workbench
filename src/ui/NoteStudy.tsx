/**
 * 截图 Note 的阅读和复习：
 * - 图片上的遮挡框（复习时点开）
 * - 全屏看图：双指缩放、拖动、双击放大，左右滑翻到上一张 / 下一张
 * - 遮挡编辑：用笔或手指拉框盖住要背的字
 * - 批量裁截图：裁一次，几张截图用同一个框；同尺寸的截图下次自动套用
 */
import { createContext, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { cropBlob, imageSize, type Box } from '../lib/imageproc';
import { useImageURL } from '../lib/mistakes';
import { noteImages, rectFrom, rememberCrop, rememberedCrop, type CropBox } from '../lib/noteStudy';
import { highlightTexts, origImages } from '../lib/noteTidy';
import type { MaskRect, Note } from '../lib/types';

export interface NoteImgCtx {
  masks: Record<string, MaskRect[]>;
  /** 遮住重点（复习时打开） */
  hide: boolean;
  revealed: Set<string>;
  reveal: (key: string) => void;
  /** 揭开了没有（「全部揭开」以后都算揭开） */
  isRevealed: (key: string) => boolean;
  /** 点图片：全屏看 */
  onOpen?: (id: string) => void;
  /** 「框遮挡」模式：点图片打开遮挡编辑 */
  editMasks?: (id: string) => void;
}
export const NoteImgContext = createContext<NoteImgCtx | null>(null);
/** ==重点== 的 key：去掉排版符号和空白，渲染出来的字和原文对得上 */
export const hlKey = (t: string) => 'hl:' + t.replace(/[*_`$\\\s]/g, '');

const pct = (v: number) => `${(v * 100).toFixed(3)}%`;

function Masks({ id, rects, ctx, editing }: { id: string; rects: MaskRect[]; ctx: NoteImgCtx; editing?: boolean }) {
  if (!rects.length || (!ctx.hide && !editing)) return null;
  return (
    <>
      {rects.map((r, i) => {
        const key = `${id}:${i}`;
        const open = !ctx.hide || ctx.isRevealed(key);
        return (
          <button
            key={i}
            type="button"
            className={`nmask ${open ? 'open' : ''}`}
            style={{ left: pct(r[0]), top: pct(r[1]), width: pct(r[2]), height: pct(r[3]) }}
            aria-label={open ? `遮挡 ${i + 1}（已揭开）` : `揭开遮挡 ${i + 1}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (!editing) ctx.reveal(key);
            }}
          />
        );
      })}
    </>
  );
}

/** Note 里的一张图：可以带遮挡框，点一下全屏看 */
export function MaskedImg({ id, url, ctx, alt = '笔记图片' }: { id: string; url: string; ctx: NoteImgCtx; alt?: string }) {
  const rects = ctx.masks[id] || [];
  return (
    <span
      className={`nimg ${ctx.editMasks ? 'editing' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={ctx.editMasks ? '给这张图框遮挡' : '全屏看这张图'}
      onClick={() => (ctx.editMasks ? ctx.editMasks(id) : ctx.onOpen?.(id))}
    >
      <img className="note-img" src={url} alt={alt} draggable={false} />
      <Masks id={id} rects={rects} ctx={ctx} editing={!!ctx.editMasks} />
      {ctx.editMasks && <span className="nimg-hint">{rects.length ? `✂️ ${rects.length} 个遮挡 · 点这里改` : '✂️ 点这里框遮挡'}</span>}
    </span>
  );
}

/** 全屏看图。缩放到 1 倍时左右滑翻页 */
export function ImageViewer({ ids, start, ctx, remove, originals, onClose }: { remove?: (id:string)=>Promise<boolean>; originals:string[]; ids: string[]; start: number; ctx: NoteImgCtx; onClose: () => void }) {
  const [i, setI] = useState(Math.max(0, Math.min(start, ids.length - 1)));
  const id = ids[i];
  const url = useImageURL(id);
  const [t, setT] = useState({ s: 1, x: 0, y: 0 });
  const ptrs = useRef(new Map<number, [number, number]>());
  const g = useRef<{ s: number; x: number; y: number; d: number; mx: number; my: number; sx: number; sy: number; moved: number } | null>(null);
  const lastTap = useRef(0);
  const go = (d: number) => {
    const n = i + d;
    if (n < 0 || n >= ids.length) return;
    setI(n);
    setT({ s: 1, x: 0, y: 0 });
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  const begin = () => {
    const ps = [...ptrs.current.values()];
    const [a, b] = ps;
    g.current = {
      s: t.s,
      x: t.x,
      y: t.y,
      d: b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0,
      mx: b ? (a[0] + b[0]) / 2 : a[0],
      my: b ? (a[1] + b[1]) / 2 : a[1],
      sx: a[0],
      sy: a[1],
      moved: 0,
    };
  };
  const down = (e: RPointerEvent) => {
    ptrs.current.set(e.pointerId, [e.clientX, e.clientY]);
    begin();
  };
  const move = (e: RPointerEvent) => {
    if (!ptrs.current.has(e.pointerId) || !g.current) return;
    ptrs.current.set(e.pointerId, [e.clientX, e.clientY]);
    const ps = [...ptrs.current.values()];
    const s0 = g.current;
    if (ps.length >= 2) {
      const [a, b] = ps;
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const s = Math.max(1, Math.min(6, (s0.s * d) / (s0.d || d)));
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      setT({ s, x: s0.x + (mx - s0.mx), y: s0.y + (my - s0.my) });
      s0.moved = 99;
    } else {
      const [a] = ps;
      s0.moved = Math.max(s0.moved, Math.hypot(a[0] - s0.sx, a[1] - s0.sy));
      if (t.s > 1) setT({ s: t.s, x: s0.x + (a[0] - s0.mx), y: s0.y + (a[1] - s0.my) });
    }
  };
  const up = (e: RPointerEvent) => {
    const s0 = g.current;
    const p = ptrs.current.get(e.pointerId);
    ptrs.current.delete(e.pointerId);
    if (ptrs.current.size) return begin();
    g.current = null;
    if (!s0 || !p) return;
    if (t.s <= 1.02 && s0.moved > 10) {
      const dx = p[0] - s0.sx;
      const dy = p[1] - s0.sy;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
      setT({ s: 1, x: 0, y: 0 });
      return;
    }
    if (s0.moved < 8) {
      const now = Date.now();
      if (now - lastTap.current < 320) {
        setT(t.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 });
        lastTap.current = 0;
      } else lastTap.current = now;
    }
    if (t.s < 1.02) setT({ s: 1, x: 0, y: 0 });
  };
  const rects = ctx.masks[id] || [];
  const hidden = ctx.hide ? rects.filter((_, k) => !ctx.isRevealed(`${id}:${k}`)).length : 0;
  return (
    <div className="iv" role="dialog" aria-label="全屏看图">
      <div className="iv-bar">
        <span className="iv-count">
          {i + 1} / {ids.length}
        </span>
        {hidden > 0 && (
          <button className="small" onClick={() => rects.forEach((_, k) => ctx.reveal(`${id}:${k}`))}>
            揭开这张（{hidden}）
          </button>
        )}
        <span className="iv-tip">双指缩放 · 双击放大 · 左右滑翻页</span>
        <button aria-label="上一张" disabled={i === 0} onClick={() => go(-1)}>
          ‹
        </button>
        <button aria-label="下一张" disabled={i === ids.length - 1} onClick={() => go(1)}>
          ›
        </button>
        {remove && originals.includes(id) && <button onClick={async()=>{if(await remove(id))onClose()}}>删除原截图</button>}
        <button aria-label="关闭" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="iv-stage" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="iv-layer" style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})` }}>
          {url ? <img src={url} alt={`第 ${i + 1} 张`} draggable={false} /> : <span className="fig-loading" />}
          <Masks id={id} rects={rects} ctx={ctx} />
        </div>
      </div>
    </div>
  );
}

/** 遮挡编辑：拉框盖住要背的字；点一下已有的框删掉它 */
export function MaskEditor({ id, rects: init, onDone, onCancel }: { id: string; rects: MaskRect[]; onDone: (r: MaskRect[]) => void; onCancel: () => void }) {
  const url = useImageURL(id);
  const [rects, setRects] = useState<MaskRect[]>(init);
  const [hist, setHist] = useState<MaskRect[][]>([]);
  const [draft, setDraft] = useState<MaskRect | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const start = useRef<[number, number] | null>(null);
  const pt = (e: RPointerEvent): [number, number] => {
    const r = stage.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  const commit = (next: MaskRect[]) => {
    setHist((h) => [...h, rects]);
    setRects(next);
  };
  return (
    <div className="sheet-backdrop">
      <div className="sheet sheet-wide mask-editor">
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <b>框遮挡（{rects.length} 个）</b>
          <span className="muted small">用笔或手指拉一个框，盖住要背的字（关键词、结论、公式）。点一下框就删掉。复习时这些地方先遮住，点开对答案。</span>
        </div>
        <div className="mask-wrap">
          <div
            className="mask-stage"
            ref={stage}
            onPointerDown={(e) => {
              stage.current!.setPointerCapture(e.pointerId);
              start.current = pt(e);
            }}
            onPointerMove={(e) => start.current && setDraft(rectFrom(start.current, pt(e)))}
            onPointerUp={(e) => {
              const a = start.current;
              start.current = null;
              setDraft(null);
              if (!a) return;
              const b = pt(e);
              const r = rectFrom(a, b);
              if (r) return commit([...rects, r]);
              // 点一下：点在哪个框里就删哪个
              const hit = rects.findIndex(([x, y, w, h]) => b[0] >= x && b[0] <= x + w && b[1] >= y && b[1] <= y + h);
              if (hit >= 0) commit(rects.filter((_, k) => k !== hit));
            }}
            onPointerCancel={() => ((start.current = null), setDraft(null))}
          >
            {url ? <img src={url} alt="要框遮挡的图" draggable={false} /> : <span className="fig-loading" />}
            {rects.map((r, k) => (
              <i key={k} className="mask-r" style={{ left: pct(r[0]), top: pct(r[1]), width: pct(r[2]), height: pct(r[3]) }} />
            ))}
            {draft && <i className="mask-r draft" style={{ left: pct(draft[0]), top: pct(draft[1]), width: pct(draft[2]), height: pct(draft[3]) }} />}
          </div>
        </div>
        <div className="row wrap">
          <button className="primary" onClick={() => onDone(rects)}>
            完成
          </button>
          <button disabled={!hist.length} onClick={() => (setRects(hist[hist.length - 1]), setHist((h) => h.slice(0, -1)))}>
            撤销
          </button>
          <button disabled={!rects.length} onClick={() => commit([])}>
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

const FULL: CropBox = [0, 0, 1000, 1000];
const isFull = (b: CropBox) => b[0] <= 2 && b[1] <= 2 && b[2] >= 998 && b[3] >= 998;
type Drag = { kind: 'move'; start: [number, number]; box: CropBox } | { kind: 'corner'; c: number } | { kind: 'new'; start: [number, number] };

/**
 * 插截图：几张一起裁，用同一个框（笔记 App 的工具栏、状态栏位置都一样）。
 * 同一尺寸的截图会记住上次的框，下次直接套用。
 */
export function ShotCropper({ files, onDone, onEdit, onCancel, forRecognition = false }: { files: Blob[]; onDone: (bs: Blob[]) => void; onEdit?: (b: Blob) => void; onCancel: () => void; forRecognition?: boolean }) {
  const [i, setI] = useState(0);
  const [sizes, setSizes] = useState<{ w: number; h: number }[] | null>(null);
  const [box, setBox] = useState<CropBox>(FULL);
  const [remembered, setRemembered] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all(files.map((f) => imageSize(f).catch(() => ({ w: 0, h: 0 })))).then((s) => {
      if (!alive) return;
      setSizes(s);
      const r = !forRecognition && s[0]?.w ? rememberedCrop(s[0].w, s[0].h) : null;
      if (r) {
        setBox(r);
        setRemembered(true);
      }
    });
    return () => {
      alive = false;
    };
  }, [files, forRecognition]);
  useEffect(() => {
    const u = URL.createObjectURL(files[i]);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [files, i]);

  const pt = (e: RPointerEvent): [number, number] => {
    const r = stage.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(1000, ((e.clientX - r.left) / r.width) * 1000)), Math.max(0, Math.min(1000, ((e.clientY - r.top) / r.height) * 1000))];
  };
  const down = (e: RPointerEvent) => {
    stage.current!.setPointerCapture(e.pointerId);
    const [x, y] = pt(e);
    const r = stage.current!.getBoundingClientRect();
    const tx = (36 / r.width) * 1000;
    const ty = (36 / r.height) * 1000;
    const cs: [number, number][] = [
      [box[0], box[1]],
      [box[2], box[1]],
      [box[2], box[3]],
      [box[0], box[3]],
    ];
    const c = cs.findIndex(([cx, cy]) => Math.abs(cx - x) < tx && Math.abs(cy - y) < ty);
    if (c >= 0) drag.current = { kind: 'corner', c };
    else if (x > box[0] && x < box[2] && y > box[1] && y < box[3] && !isFull(box)) drag.current = { kind: 'move', start: [x, y], box };
    else drag.current = { kind: 'new', start: [x, y] };
  };
  const move = (e: RPointerEvent) => {
    const m = drag.current;
    if (!m) return;
    const [x, y] = pt(e);
    if (m.kind === 'move') {
      const dx = Math.max(-m.box[0], Math.min(1000 - m.box[2], x - m.start[0]));
      const dy = Math.max(-m.box[1], Math.min(1000 - m.box[3], y - m.start[1]));
      setBox([m.box[0] + dx, m.box[1] + dy, m.box[2] + dx, m.box[3] + dy]);
    } else if (m.kind === 'new') setBox([Math.min(m.start[0], x), Math.min(m.start[1], y), Math.max(m.start[0], x), Math.max(m.start[1], y)]);
    else
      setBox((b) => {
        const n = [...b] as CropBox;
        if (m.c === 0 || m.c === 3) n[0] = Math.min(x, b[2] - 30);
        if (m.c === 1 || m.c === 2) n[2] = Math.max(x, b[0] + 30);
        if (m.c === 0 || m.c === 1) n[1] = Math.min(y, b[3] - 30);
        if (m.c === 2 || m.c === 3) n[3] = Math.max(y, b[1] + 30);
        return n;
      });
  };
  const up = () => {
    drag.current = null;
    setBox((b) => (b[2] - b[0] < 30 || b[3] - b[1] < 30 ? FULL : b));
  };
  const finish = async (crop: boolean) => {
    setBusy(true);
    try {
      const b = box.map(Math.round) as CropBox;
      if (!crop || isFull(b)) {
        if (!forRecognition && crop && sizes) for (const s of sizes) s.w && rememberCrop(s.w, s.h, null);
        return onDone(files);
      }
      if (!forRecognition && sizes) for (const s of sizes) s.w && rememberCrop(s.w, s.h, b);
      onDone(await Promise.all(files.map((f) => cropBlob(f, b as Box))));
    } finally {
      setBusy(false);
    }
  };
  const n = files.length;
  const mixed = !!sizes && new Set(sizes.map((s) => `${s.w}x${s.h}`)).size > 1;
  return (
    <div className="sheet-backdrop">
      <div className="sheet sheet-wide">
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <b>{forRecognition ? '选择要识别的范围' : n > 1 ? `插入 ${n} 张截图` : '插入图片'}</b>
          <span className="muted small">
            拖一个框，裁掉笔记 App 的工具栏、状态栏和空白{n > 1 ? `，${n} 张都按这个框裁` : ''}。
            {!forRecognition && (remembered ? ' 已套用上次同尺寸截图的框。' : ' 下次同尺寸的截图会自动套用。')}
          </span>
        </div>
        {n > 1 && (
          <div className="row wrap shot-pages">
            {files.map((_, k) => (
              <button key={k} className={`chip ${k === i ? 'on' : ''}`} onClick={() => setI(k)}>
                第 {k + 1} 张
              </button>
            ))}
            {mixed && <span className="small warn-text">这几张尺寸不一样，框按比例套用，每张都看一下。</span>}
          </div>
        )}
        <div className="crop-wrap">
          <div className="crop-stage" ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
            {url && <img src={url} alt={`截图 ${i + 1}`} draggable={false} />}
            {!isFull(box) && (
              <div
                className="crop-shade"
                style={{
                  clipPath: `polygon(0 0,100% 0,100% 100%,0 100%,0 0,${box[0] / 10}% ${box[1] / 10}%,${box[0] / 10}% ${box[3] / 10}%,${box[2] / 10}% ${box[3] / 10}%,${box[2] / 10}% ${box[1] / 10}%,${box[0] / 10}% ${box[1] / 10}%)`,
                }}
              />
            )}
            <div className="crop-box" style={{ left: `${box[0] / 10}%`, top: `${box[1] / 10}%`, width: `${(box[2] - box[0]) / 10}%`, height: `${(box[3] - box[1]) / 10}%` }}>
              <i className="h tl" />
              <i className="h tr" />
              <i className="h br" />
              <i className="h bl" />
            </div>
          </div>
        </div>
        <div className="row wrap">
          <button className="primary" disabled={busy || !sizes} onClick={() => finish(true)}>
            {forRecognition ? (isFull(box) ? '识别整张图' : '裁好并识别') : isFull(box) ? `插入${n > 1 ? ` ${n} 张` : ''}` : `裁好插入${n > 1 ? `（${n} 张）` : ''}`}
          </button>
          {!isFull(box) && (
            <button disabled={busy} onClick={() => (setBox(FULL), setRemembered(false))}>
              不裁了
            </button>
          )}
          {onEdit && n === 1 && (
            <button disabled={busy} onClick={() => onEdit(files[0])} title="白色画笔擦掉多余的字">
              ✏️ 擦掉多余的
            </button>
          )}
          <button className="ghost" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}

export function useNoteImgs(note: Pick<Note, 'markdown' | 'masks'> | null | undefined, opts: { removeOriginal?: (id:string)=>Promise<boolean>; hide: boolean; editMasks?: (id: string) => void }) {
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [viewer, setViewer] = useState<string | null>(null);
  const isRevealed = (k: string) => revealed.has('*') || revealed.has(k);
  const ctx: NoteImgCtx = {
    masks: note?.masks || {},
    hide: opts.hide,
    revealed,
    reveal: (k) => setRevealed((s) => new Set(s).add(k)),
    isRevealed,
    onOpen: (id) => setViewer(id),
    editMasks: opts.editMasks,
  };
  const shown = note ? [...new Set(noteImages(note.markdown))] : [];
  // 全屏看图：正文里的图 + 整理成文字以后留着的原截图
  const ids = note ? [...new Set([...shown, ...origImages(note.markdown)])] : [];
  const hiddenLeft = opts.hide && note
    ? Object.entries(ctx.masks).reduce((a, [id, xs]) => a + (shown.includes(id) ? xs.filter((_, i) => !isRevealed(`${id}:${i}`)).length : 0), 0) +
      highlightTexts(note.markdown).filter((t) => !isRevealed(hlKey(t))).length
    : 0;
  const revealAll = () => setRevealed(new Set(['*']));
  const viewerEl = viewer && ids.includes(viewer) ? <ImageViewer originals={origImages(note?.markdown||"")} remove={opts.removeOriginal} ids={ids} start={ids.indexOf(viewer)} ctx={ctx} onClose={() => setViewer(null)} /> : null;
  return { ctx, viewerEl, hiddenLeft, revealAll, reset: () => setRevealed(new Set()) };
}
