import { useEffect, useRef, useState } from 'react';
import { transcribeVariantWork } from '../lib/ai';
import { db } from '../lib/db';
import { useImageURL } from '../lib/mistakes';
import { removeVariantWorkImage } from '../lib/originals';
import { FigMd } from './QuestionView';

function WorkPhoto({ id, index, onRemove }: { id: string; index: number; onRemove?: () => void }) {
  const url = useImageURL(id);
  return <div>
    {url && <a href={url} target="_blank" rel="noreferrer"><img src={url} className="work-photo" alt={`作答图 ${index + 1}`} /></a>}
    {onRemove && <button className="ghost small" onClick={onRemove}>删除作答图 {index + 1}</button>}
  </div>;
}

export default function VariantWork({ ids, text, auto, saveText }: {
  ids: string[];
  text?: string;
  auto: boolean;
  saveText: (text: string, before?: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const attempted = useRef('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function recognize() {
    if (request.current || busy || !ids.length) return;
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy(true);
    setError('');
    try {
      const pages = await db.images.bulkGet(ids);
      if (pages.some(row => !row)) throw Error('部分作答图找不到');
      const result = await transcribeVariantWork(pages.map(row => row!.blob), ctrl.signal);
      if (!result.trim()) throw Error('未识别出作答');
      if (!ctrl.signal.aborted) await saveText(result, text);
    } catch {
      if (!ctrl.signal.aborted) setError('识别失败。原作答已保存，可以重试或手动补录。');
    } finally {
      request.current = null;
      setBusy(false);
    }
  }
  const attempt = ids.join('|');
  useEffect(() => {
    if (!auto || text || !attempt || attempted.current) return;
    const timer = setTimeout(() => {
      attempted.current = attempt;
      void recognize();
    }, 0);
    return () => clearTimeout(timer);
  }, [auto, attempt, text]);

  async function remove(id: string) {
    if (busy || !text?.trim() || !confirm('删除这张原作答图？已保存的作答文字、交卷和正误记录会保留。')) return;
    try {
      await removeVariantWorkImage(id, true);
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : '图片未删除'); }
  }

  return <section className="small">
    <div className="row wrap">{ids.map((id, i) => <WorkPhoto key={id} id={id} index={i} onRemove={text?.trim() && !busy ? () => remove(id) : undefined} />)}</div>
    {text && <div><b>我的作答文字</b><FigMd text={text} /></div>}
    {draft !== null ? <div>
      <textarea aria-label="作答文字" rows={4} value={draft} onChange={e => setDraft(e.target.value)} />
      <button disabled={busy || !draft.trim()} onClick={async () => {
        try { await saveText(draft.trim(), text); setDraft(null); setError(''); }
        catch { setError('作答已变化，请重新打开再编辑。'); }
      }}>保存作答文字</button>
      <button onClick={() => setDraft(null)}>取消</button>
    </div> : <div className="row wrap">
      {busy ? <span role="status">正在识别作答…</span> : <>
        {!!ids.length && !text && <button onClick={recognize}>识别作答</button>}
        <button onClick={() => setDraft(text || '')}>{text ? '编辑作答文字' : '手动补录作答'}</button>
      </>}
    </div>}
    {error && <p role="status">{error}</p>}
  </section>;
}
