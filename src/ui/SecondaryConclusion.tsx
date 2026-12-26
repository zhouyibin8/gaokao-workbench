import { useEffect, useRef, useState } from 'react';
import { suggestSecondaryConclusion } from '../lib/ai';
import { explainError } from '../lib/llm';
import { useImageURL } from '../lib/mistakes';
import { blankConclusion, readConclusion, writeConclusion, type Conclusion } from '../lib/secondaryConclusion';
import { NoteView } from './MistakeNote';
import RichToolbar from './RichToolbar';

function ProofImage({ id, remove }: { id: string; remove: () => void }) {
  const url = useImageURL(id);
  return <span>
    {url && <img src={url} alt="证明图片" style={{ width: 80, height: 60, objectFit: 'contain' }} />}
    <button type="button" className="small" onClick={remove}>移除这张证明图片</button>
  </span>;
}

export default function SecondaryConclusion({ id, title, subject, markdown, onChange }: {
  id: string; title: string; subject: '数学' | '物理'; markdown: string; onChange: (markdown: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [suggestion, setSuggestion] = useState<Pick<Conclusion, 'conclusion' | 'conditions'>>();
  const proof = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController>();
  const latest = useRef(markdown);
  latest.current = markdown;
  useEffect(() => () => request.current?.abort(), []);

  const section = readConclusion(markdown);
  const fields = section?.fields ?? blankConclusion;
  const change = (patch: Partial<Conclusion>) => {
    const current = readConclusion(latest.current)?.fields ?? blankConclusion;
    const updated = writeConclusion(latest.current, { ...current, ...patch });
    latest.current = updated;
    onChange(updated);
  };
  const suggest = async () => {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setSuggestion(undefined);
    try {
      const background = section ? markdown.slice(0, section.start) + markdown.slice(section.end) : markdown;
      const value = await suggestSecondaryConclusion(subject, title, [
        fields.conclusion, fields.conditions, background.replace(/!\[[^\]]*\]\([^)]*\)/g, ''),
      ].join('\n').slice(0, 5000), controller.signal);
      if (controller.signal.aborted) return;
      if (value.conclusion || value.conditions) setSuggestion(value);
      else setError('没有可用的结论或条件建议，可以自己填写。');
    } catch (e) {
      if (!controller.signal.aborted) setError(explainError(e));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return <details className="no-print card secondary-conclusion" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>二级结论（选填）</summary>
    {open && <>
      <label>结论<textarea className="secondary-field" aria-label="结论" rows={2} value={fields.conclusion}
        onChange={e => change({ conclusion: e.target.value })} placeholder="公式或规律，可用 LaTeX" /></label>
      <label>适用条件／使用场景<textarea className="secondary-field" aria-label="适用条件" rows={2} value={fields.conditions}
        onChange={e => change({ conditions: e.target.value })} placeholder="何时能用、不能用，有哪些限制" /></label>
      <button type="button" className="small" disabled={busy} onClick={suggest}>{busy ? '正在查找建议…' : 'AI 建议结论和条件'}</button>
      {error && <p role="status">{error}</p>}
      {suggestion && <section aria-label="AI 建议">
        <NoteView markdown={(suggestion.conclusion ? '**结论** ' + suggestion.conclusion : '') + '\n\n' + (suggestion.conditions ? '**适用条件** ' + suggestion.conditions : '')} />
        <button type="button" className="small" onClick={() => {
          change({
            ...(suggestion.conclusion && { conclusion: suggestion.conclusion }),
            ...(suggestion.conditions && { conditions: suggestion.conditions }),
          });
          setSuggestion(undefined);
        }}>采用结论和条件建议</button>
        <button type="button" className="small ghost" onClick={() => setSuggestion(undefined)}>关闭建议</button>
      </section>}
      <label>证明／推导<textarea className="secondary-field" ref={proof} aria-label="证明／推导" rows={4} value={fields.proof}
        onChange={e => change({ proof: e.target.value })} placeholder="写下自己的推导，也可以以后补" /></label>
      <RichToolbar ta={proof} value={fields.proof} onChange={value => change({ proof: value })} ownerId={id} />
      <div className="row wrap">{[...new Set([...fields.proof.matchAll(/!\[[^\]]*\]\(img:([\w-]+)\)/g)].map(match => match[1]))].map(imageId =>
        <ProofImage key={imageId} id={imageId} remove={() => {
          const current = readConclusion(latest.current)?.fields.proof ?? '';
          change({ proof: current.replace(new RegExp('!\\[[^\\]\\n]*\\]\\(img:' + imageId + '\\)', 'g'), '') });
        }} />
      )}</div>
    </>}
  </details>;
}
