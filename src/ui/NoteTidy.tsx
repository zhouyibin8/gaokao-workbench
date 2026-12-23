/**
 * 截图整理成文字：Note 里的手写笔记截图 → 排版整齐的 Markdown。
 * 一张截图一次 AI 调用。结果和原图左右对照，可以改文字、重新框图、补图，选「换成文字 / 文字放截图下面 / 不要」，最后一起放进 Note。
 * 原截图不删：换成文字以后留一个「📷 原截图」，点开就是原图（遮挡也还在）。
 */
import { useEffect, useRef, useState } from 'react';
import { noteToMarkdown } from '../lib/ai';
import { cropBlob, padBox, type Box } from '../lib/imageproc';
import { explainError } from '../lib/llm';
import { getImageBlob, putImage, useImageURL } from '../lib/mistakes';
import { applyTidy, dropTitle, placeFigures, tidyNoteMd, type TidyMode } from '../lib/noteTidy';
import type { Note } from '../lib/types';
import { NoteView } from './MistakeNote';
import PhotoCropper from './PhotoCropper';

/** 整理时裁出来的图，alt 都以「图：」开头，再整理时默认不勾 */
export const FIG_ALT = '图：';
const IMG_ALT_RE = /!\[([^\]]*)\]\(img:([\w-]+)\)/g;

interface Item {
  state: 'wait' | 'busy' | 'done' | 'error';
  text: string;
  figs: { id: string; box: Box }[];
  err?: string;
  mode: TidyMode | 'skip';
  editing?: boolean;
}

function Thumb({ id, boxes }: { id: string; boxes?: Box[] }) {
  const url = useImageURL(id);
  return (
    <span className="tidy-orig">
      {url ? <img src={url} alt="原截图" /> : <span className="fig-loading" />}
      {boxes?.map((b, k) => (
        <i key={k} className="tidy-fbox" style={{ left: `${b[0] / 10}%`, top: `${b[1] / 10}%`, width: `${(b[2] - b[0]) / 10}%`, height: `${(b[3] - b[1]) / 10}%` }}>
          <b>图{k + 1}</b>
        </i>
      ))}
    </span>
  );
}

export default function NoteTidy({ note, md, onApply, onClose }: { note: Pick<Note, 'id' | 'title' | 'subject' | 'masks'>; md: string; onApply: (md: string, n: number) => void; onClose: () => void }) {
  const imgs = [...md.matchAll(IMG_ALT_RE)].map((m) => ({ alt: m[1], id: m[2] })).filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i);
  const [pick, setPick] = useState<Set<string>>(() => new Set(imgs.filter((x) => !x.alt.startsWith(FIG_ALT)).map((x) => x.id)));
  const [items, setItems] = useState<Record<string, Item>>({});
  const [started, setStarted] = useState(false);
  const [crop, setCrop] = useState<{ id: string; blob: Blob; replace?: string } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const order = imgs.map((x) => x.id).filter((id) => pick.has(id));
  const set = (id: string, p: Partial<Item>) => setItems((s) => ({ ...s, [id]: { ...s[id], ...p } }));

  const tidyOne = async (id: string, signal: AbortSignal) => {
    set(id, { state: 'busy', err: undefined });
    try {
      const blob = await getImageBlob(id);
      if (!blob) throw new Error('找不到这张图');
      const masks = (note.masks?.[id] || []).map(([x, y, w, h]) => [x * 1000, y * 1000, (x + w) * 1000, (y + h) * 1000] as Box);
      const r = await noteToMarkdown(blob, note.subject, masks, signal);
      const figs: { id: string; box: Box; caption: string }[] = [];
      for (const f of r.figures) {
        const box = padBox(f.box, 10);
        const c = await cropBlob(blob, box, { figure: true, removeInk: false, keepColor: true, minEdge: 500 });
        figs.push({ id: await putImage(note.id, c), box, caption: FIG_ALT + (f.caption || '笔记里的图') });
      }
      set(id, { state: 'done', text: placeFigures(dropTitle(tidyNoteMd(r.markdown), note.title), figs), figs: figs.map(({ id, box }) => ({ id, box })), mode: 'replace' });
    } catch (e) {
      if (signal.aborted) return;
      set(id, { state: 'error', err: explainError(e) });
    }
  };
  const start = async () => {
    setStarted(true);
    abort.current = new AbortController();
    const signal = abort.current.signal;
    setItems(Object.fromEntries(order.map((id) => [id, { state: 'wait', text: '', figs: [], mode: 'replace' } as Item])));
    for (const id of order) {
      if (signal.aborted) return;
      await tidyOne(id, signal);
    }
  };
  const again = (id: string) => {
    abort.current = abort.current && !abort.current.signal.aborted ? abort.current : new AbortController();
    void tidyOne(id, abort.current.signal);
  };
  const ready = order.filter((id) => items[id]?.state === 'done' && items[id].mode !== 'skip');
  const running = order.some((id) => ['wait', 'busy'].includes(items[id]?.state));
  const apply = () => {
    let out = md;
    for (const id of ready) out = applyTidy(out, id, items[id].text.trim(), items[id].mode as TidyMode);
    onApply(out, ready.length);
  };

  return (
    <div className="sheet-backdrop">
      <div className="sheet sheet-wide note-tidy">
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <b>✨ 截图整理成文字</b>
          <button className="ghost" onClick={() => (abort.current?.abort(), onClose())}>
            关闭
          </button>
        </div>
        {!started ? (
          <>
            <p className="small muted">
              AI 把手写笔记整理成排版整齐的文字：小标题、列表、表格、公式，你特意标的重点（红笔、圈、星号、遮挡）变成 ==重点==，复习「遮住重点」时会盖住。
              画的图：流程、箭头、分类树能写成文字的就写成文字；坐标图、受力图、装置图这类必须看的，从截图里裁出来放回原位。
              原截图不删，整理好以后点「📷 原截图」还能看。每张截图一次 AI 调用。
            </p>
            <div className="tidy-pick">
              {imgs.map((x, k) => (
                <label key={x.id} className={`tidy-pick-i ${pick.has(x.id) ? 'on' : ''}`}>
                  <input
                    type="checkbox"
                    checked={pick.has(x.id)}
                    aria-label={`整理第 ${k + 1} 张`}
                    onChange={(e) => setPick((s) => { const n = new Set(s); if (e.target.checked) n.add(x.id); else n.delete(x.id); return n; })}
                  />
                  <Thumb id={x.id} />
                  <span className="small">{x.alt.startsWith(FIG_ALT) ? `${x.alt}（整理出来的图）` : `第 ${k + 1} 张`}</span>
                </label>
              ))}
            </div>
            <div className="row">
              <button className="primary" disabled={!order.length} onClick={start}>
                开始整理（{order.length} 张）
              </button>
            </div>
          </>
        ) : (
          <>
            {order.map((id, k) => {
              const it = items[id];
              if (!it) return null;
              return (
                <section key={id} className={`tidy-item ${it.mode === 'skip' ? 'skipped' : ''}`}>
                  <div className="row wrap tidy-head">
                    <b>第 {k + 1} 张</b>
                    {it.state === 'wait' && <span className="muted small">排队中…</span>}
                    {it.state === 'busy' && <span className="muted small">整理中…</span>}
                    {it.state === 'error' && (
                      <>
                        <span className="small warn-text">{it.err}</span>
                        <button className="small" onClick={() => again(id)}>
                          再试一次
                        </button>
                      </>
                    )}
                    {it.state === 'done' && (
                      <>
                        <span className="seg">
                          {(
                            [
                              ['replace', '换成文字'],
                              ['below', '文字放截图下面'],
                              ['skip', '不要'],
                            ] as const
                          ).map(([m, label]) => (
                            <button key={m} className={it.mode === m ? 'on' : ''} onClick={() => set(id, { mode: m })}>
                              {label}
                            </button>
                          ))}
                        </span>
                        <button className="small" onClick={() => set(id, { editing: !it.editing })}>
                          {it.editing ? '✓ 改好了' : '✎ 改文字'}
                        </button>
                        <button className="ghost small" onClick={() => again(id)}>
                          ↻ 重新整理
                        </button>
                      </>
                    )}
                  </div>
                  <div className="tidy-cols">
                    <Thumb id={id} boxes={it.figs.map((f) => f.box)} />
                    <div className="tidy-out">
                      {it.state === 'done' &&
                        (it.editing ? (
                          <textarea className="note-src" value={it.text} onChange={(e) => set(id, { text: e.target.value })} aria-label={`第 ${k + 1} 张整理出的文字`} spellCheck={false} />
                        ) : (
                          <article className="note-print">
                            <NoteView markdown={it.text} />
                          </article>
                        ))}
                      {it.state === 'done' && (
                        <div className="row wrap small tidy-figs">
                          {it.figs.map((f, j) =>
                            it.text.includes(`img:${f.id}`) ? (
                              <span key={f.id} className="tidy-fig">
                                图{j + 1}
                                <button className="ghost small" onClick={async () => setCrop({ id, blob: (await getImageBlob(id))!, replace: f.id })}>
                                  ✂️ 重新框
                                </button>
                                <button className="ghost small" onClick={() => set(id, { text: it.text.replace(new RegExp(`\\n*!\\[[^\\]]*\\]\\(img:${f.id}\\)\\n*`), '\n\n').trim() })}>
                                  删掉
                                </button>
                              </span>
                            ) : null,
                          )}
                          <button className="ghost small" onClick={async () => setCrop({ id, blob: (await getImageBlob(id))! })}>
                            ＋ 漏了一个图，自己框
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              );
            })}
            <div className="row wrap tidy-foot">
              <button className="primary" disabled={!ready.length} onClick={apply}>
                放进 Note（{ready.length} 张）
              </button>
              {running && <span className="small muted">还在整理，整理好的可以先放进去</span>}
              <span className="small muted">「换成文字」以后原截图留成「📷 原截图」，点开就能看。</span>
            </div>
          </>
        )}
      </div>
      {crop && (
        <PhotoCropper
          src={crop.blob}
          title="框出这个图（连图上的标注一起）"
          onCancel={() => setCrop(null)}
          onDone={async (b) => {
            const c = crop;
            setCrop(null);
            const nid = await putImage(note.id, b);
            const it = items[c.id];
            const text = c.replace ? it.text.split(`img:${c.replace}`).join(`img:${nid}`) : `${it.text}\n\n![${FIG_ALT}笔记里的图](img:${nid})`;
            set(c.id, { text, figs: c.replace ? it.figs.map((f) => (f.id === c.replace ? { ...f, id: nid } : f)) : it.figs });
          }}
        />
      )}
    </div>
  );
}
