/**
 * 拍照选生词（单词本的一个功能）：拍阅读文章 / 课本 / 试卷 → AI 原样转写英文 → 点不认识的词（长按拖选可以选短语）
 * → 一次加进单词本，每个词连它所在的原句一起存（复习时原句挖空）。已经在单词本里的词有下划虚线。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Card } from '../components';
import { transcribeEnglish } from '../lib/ai';
import { db } from '../lib/db';
import { normWord } from '../lib/dict';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import { useLive } from '../lib/mistakes';
import { addPicks, bookSet, inBook, loadPhotoDraft, savePhotoDraft, sentenceAt, togglePick, tokenize, type PhotoDraft, type PhotoPick } from '../lib/photoWords';
import PhotoCropper from '../ui/PhotoCropper';
import { DictSheet } from '../ui/Lookup';

const today = () => {
  const d = new Date();
  return `${d.getMonth() + 1}-${d.getDate()}`;
};

export default function VocabPhotoPage({ go }: { go: (r: string) => void }) {
  const [draft, setDraft] = useState<PhotoDraft | null | undefined>(undefined);
  useEffect(() => void loadPhotoDraft().then(setDraft), []);
  const update = (d: PhotoDraft | null) => {
    setDraft(d);
    void savePhotoDraft(d);
  };
  const vocab = useLive(() => db.vocab.toArray(), []);
  const book = useMemo(() => bookSet(vocab || []), [vocab]);

  const [pages, setPages] = useState<Blob[]>([]);
  const [queue, setQueue] = useState<Blob[]>([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState(false);
  const [peek, setPeek] = useState<PhotoPick | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const onFiles = async (fs: File[]) => {
    const bs = await Promise.all(fs.map((f) => compressImage(f, 2000, 0.85).catch(() => f)));
    setQueue((q) => [...q, ...bs]);
  };
  const recognize = async () => {
    if (abort.current || !pages.length) return;
    const controller = new AbortController();
    abort.current = controller;
    setErr('');
    setBusy('识别照片里的英文…');
    try {
      const text = await transcribeEnglish(pages, controller.signal);
      if (controller.signal.aborted) return;
      update({ text, source: `拍照 ${today()}`, picks: [], at: Date.now() });
      setPages([]);
    } catch (e) {
      setErr(explainError(e));
    } finally {
      abort.current = null;
      setBusy('');
    }
  };

  // 长按拖选几个词 → 选成短语
  const area = useRef<HTMLDivElement>(null);
  const [phrase, setPhrase] = useState<PhotoPick | null>(null);
  useEffect(() => {
    const on = () => {
      const s = document.getSelection();
      const root = area.current;
      if (!s || s.isCollapsed || !root || !s.anchorNode || !root.contains(s.anchorNode) || !draft) return setPhrase(null);
      const t = normWord(s.toString());
      const n = t.split(' ').filter(Boolean).length;
      if (n < 2 || n > 6 || !/^[A-Za-z][A-Za-z' -]*$/.test(t)) return setPhrase(null);
      const el = (s.anchorNode.nodeType === 1 ? (s.anchorNode as Element) : s.anchorNode.parentElement)?.closest('[data-s]') as HTMLElement | null;
      setPhrase({ word: t, sentence: sentenceAt(draft.text, Number(el?.dataset.s || 0)) });
    };
    document.addEventListener('selectionchange', on);
    return () => document.removeEventListener('selectionchange', on);
  }, [draft]);

  if (draft === undefined) return <p className="muted">加载中…</p>;
  const picks = draft?.picks || [];
  const picked = new Set(picks.map((p) => normWord(p.word).toLowerCase()));
  const tokens = draft ? tokenize(draft.text) : [];

  const add = async () => {
    if (!draft) return;
    setErr('');
    setMsg('');
    const r = await addPicks(picks, draft.source, (i, n, w) => setBusy(`查词 ${i}/${n}：${w}`));
    setBusy('');
    update({ ...draft, picks: r.failed.map((f) => f.pick) });
    setMsg(`已加入单词本 ${r.added} 个${r.had ? `；${r.had} 个本来就在，补上了这句例句` : ''}。`);
    if (r.failed.length) setErr(`${r.failed.length} 个没查到（${r.failed.map((f) => f.pick.word).join('、')}）：${explainError(r.failed[0].err)}。还留在下面，可以再试。`);
  };

  return (
    <div className="page vphoto">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>📷 拍照选生词</h1>
        <button className="ghost" onClick={() => go('vocab')}>
          ← 单词本
        </button>
      </div>

      {!draft && (
        <Card title="① 拍照">
          <p className="muted small">拍阅读文章、课本、试卷都行，几张按顺序拍。AI 把英文原样转写出来，然后点不认识的词。照片不保存。</p>
          <div className="row wrap">
            <label className="btn primary">
              📷 拍照
              <input type="file" accept="image/*" capture="environment" hidden aria-label="拍照" onChange={(e) => { const fs = [...(e.target.files || [])]; e.target.value = ''; if (fs.length) void onFiles(fs); }} />
            </label>
            <label className="btn">
              🖼 从相册选
              <input type="file" accept="image/*" multiple hidden aria-label="从相册选" onChange={(e) => { const fs = [...(e.target.files || [])]; e.target.value = ''; if (fs.length) void onFiles(fs); }} />
            </label>
          </div>
          {pages.length > 0 && (
            <>
              <div className="thumbs">
                {pages.map((b, i) => (
                  <Thumb key={i} b={b} i={i} onRemove={() => setPages(pages.filter((_, j) => j !== i))} />
                ))}
              </div>
              <div className="row">
                <button className="primary" disabled={!!busy} onClick={recognize}>
                  {busy || `识别英文（${pages.length} 张）`}
                </button>
                {busy && (
                  <button className="ghost small" onClick={() => abort.current?.abort()}>
                    取消
                  </button>
                )}
              </div>
            </>
          )}
          {err && <p className="err">{err}</p>}
        </Card>
      )}

      {queue[0] && (
        <PhotoCropper
          src={queue[0]}
          title={`裁剪照片（只留英文部分）${queue.length > 1 ? ` · 还有 ${queue.length - 1} 张` : ''}`}
          onCancel={() => setQueue(queue.slice(1))}
          onDone={(b) => {
            setPages((p) => [...p, b]);
            setQueue(queue.slice(1));
          }}
        />
      )}

      {draft && (
        <Card
          title="② 点不认识的词"
          actions={
            <>
              <button className="ghost small" onClick={() => setEditing(!editing)}>
                {editing ? '完成' : '✎ 改文字'}
              </button>
              <button
                className="ghost small"
                onClick={() => {
                  if (!picks.length || confirm('换一张？还没加入的选词会清掉。')) update(null);
                }}
              >
                换一张
              </button>
            </>
          }
        >
          <div className="row wrap small">
            <label>
              来源{' '}
              <input value={draft.source} onChange={(e) => update({ ...draft, source: e.target.value })} aria-label="来源" style={{ width: 200 }} />
            </label>
            <span className="muted">点一下选中，再点取消；长按拖选几个词可以选成短语。<span className="vp-inbook">虚线</span>＝单词本里已经有。</span>
          </div>
          {editing ? (
            <textarea value={draft.text} onChange={(e) => update({ ...draft, text: e.target.value })} rows={12} aria-label="转写的英文" style={{ width: '100%' }} />
          ) : (
            <div className="vp-text paper" ref={area} data-noclip>
              {tokens.map((t) =>
                t.word ? (
                  <span
                    key={t.s}
                    data-s={t.s}
                    role="button"
                    tabIndex={0}
                    aria-pressed={picked.has(normWord(t.text).toLowerCase())}
                    className={`vp-w ${picked.has(normWord(t.text).toLowerCase()) ? 'on' : ''} ${inBook(book, t.text) ? 'vp-inbook' : ''}`}
                    onClick={() => {
                      if (!document.getSelection()?.isCollapsed) return;
                      update({ ...draft, picks: togglePick(picks, { word: t.text, sentence: sentenceAt(draft.text, t.s) }) });
                    }}
                  >
                    {t.text}
                  </span>
                ) : (
                  <span key={t.s}>{t.text}</span>
                ),
              )}
            </div>
          )}
          {phrase && (
            <button
              className="lk-sel-btn vp-phrase"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                update({ ...draft, picks: togglePick(picks, phrase) });
                document.getSelection()?.removeAllRanges();
                setPhrase(null);
              }}
            >
              ＋ 选短语「{phrase.word}」
            </button>
          )}
        </Card>
      )}

      {draft && (picks.length > 0 || msg || err) && (
        <div className="sticky-actions vp-bar">
          {picks.length > 0 && (
            <div className="row wrap">
              {picks.map((p) => (
                <span key={p.word} className="chip on vp-chip">
                  <button className="ghost small" onClick={() => setPeek(p)} title="先看看意思">
                    {p.word}
                  </button>
                  <button className="ghost small" aria-label={`不选 ${p.word}`} onClick={() => update({ ...draft, picks: togglePick(picks, p) })}>
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}
          {msg && <p className="small ok-text">{msg}</p>}
          {err && <p className="err">{err}</p>}
          <div className="row">
            <button className="primary" disabled={!picks.length || !!busy} onClick={add}>
              {busy || `加入单词本（${picks.length} 个）`}
            </button>
            {msg && (
              <button className="ghost" onClick={() => go('vocab')}>
                去单词本
              </button>
            )}
          </div>
        </div>
      )}
      {peek && <DictSheet word={peek.word} sentence={peek.sentence} source={draft?.source} onClose={() => setPeek(null)} />}
    </div>
  );
}

function Thumb({ b, i, onRemove }: { b: Blob; i: number; onRemove: () => void }) {
  const url = useMemo(() => URL.createObjectURL(b), [b]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <div className="thumb-wrap">
      <img src={url} alt={`第 ${i + 1} 张`} />
      <button className="ghost small" onClick={onRemove} aria-label={`删掉第 ${i + 1} 张`}>
        ✕
      </button>
    </div>
  );
}
