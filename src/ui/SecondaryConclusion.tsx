import { useEffect, useRef, useState } from 'react';
import { compressImage } from '../lib/image';
import { suggestSecondaryConclusion, transcribeHandwriting } from '../lib/ai';
import { explainError } from '../lib/llm';
import { getImageBlob, putImage, useImageURL } from '../lib/mistakes';
import { blankConclusion, readConclusion, writeConclusion, type Conclusion } from '../lib/secondaryConclusion';
import { ShotCropper } from './NoteStudy';
import { NoteView } from './MistakeNote';
import RichToolbar from './RichToolbar';
import { insertImageTranscript } from '../lib/noteImages';

function TranscriptPreview({ label, text, onChange }: { label: string; text: string; onChange: (text: string) => void }) {
  const [editing, setEditing] = useState(false);
  return <div className="transcript-preview">
    <div className="row wrap">
      <strong>{label}</strong>
      <button type="button" className="small ghost" onClick={() => setEditing(!editing)}>
        {editing ? '预览排版' : '编辑识别文字'}
      </button>
    </div>
    {editing ? <textarea className="secondary-field" aria-label={label} rows={6} value={text} onChange={e => onChange(e.target.value)} />
      : <NoteView markdown={text} />}
  </div>;
}

export function SectionImage({ id, label, remove, onRecognized, kind = 'proof' }: {
  id: string; label: string; remove?: () => void; kind?: 'proof' | 'note'; onRecognized?: (text: string) => void;
}) {
  const url = useImageURL(id);
  const [reading, setReading] = useState(false);
  const [text, setText] = useState<string>();
  const [error, setError] = useState('');
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);

  async function recognize() {
    const controller = new AbortController();
    request.current = controller;
    setReading(true);
    setError('');
    try {
      const blob = await getImageBlob(id);
      if (controller.signal.aborted) return;
      if (!blob) throw Error('图片暂不可用，请稍后重试。');
      const result = await transcribeHandwriting(blob, controller.signal, kind);
      if (controller.signal.aborted) return;
      if (result.trim()) setText(result);
      else setError('这张图没有可转写的文字或公式。');
    } catch (e) {
      if (!controller.signal.aborted) setError(explainError(e));
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }

  return <div>
    {url && <img src={url} alt={label} style={{ width: 80, height: 60, objectFit: 'contain' }} />}
    {onRecognized && text === undefined && <button type="button" className="small" disabled={reading || !url} onClick={recognize}>
      {reading ? '正在识别…' : error ? '重试识别' : 'AI 识别文字和公式'}
    </button>}
    {remove && <button type="button" className="small" onClick={remove}>移除这张{label}</button>}
    {error && <p className="small" role="status">{error}</p>}
    {onRecognized && text !== undefined && <div>
      <TranscriptPreview label={kind === 'proof' ? '核对证明转写' : '核对图片转写'} text={text} onChange={setText} />
      <button type="button" className="small" disabled={!text.trim()} onClick={() => {
        onRecognized(text.trim());
        setText(undefined);
      }}>{kind === 'proof' ? '加入证明' : '加入笔记正文'}</button>
      <button type="button" className="small ghost" onClick={() => setText(undefined)}>取消转写</button>
    </div>}
  </div>;
}

export default function SecondaryConclusion({ id, title, subject, markdown, onChange, defaultOpen = false, onAttachmentBusy }: {
  id: string; title: string; subject: '数学' | '物理'; markdown: string; onChange: (markdown: string) => void; defaultOpen?: boolean; onAttachmentBusy?: (active: boolean) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [suggestion, setSuggestion] = useState<Pick<Conclusion, 'conclusion' | 'conditions'>>();
  const [editConclusion, setEditConclusion] = useState(false);
  const [cropFiles, setCropFiles] = useState<Blob[]>();
  const [photo, setPhoto] = useState<Blob>();
  const [recognized, setRecognized] = useState<string>();
  const [reading, setReading] = useState(false);
  const [inserting, setInserting] = useState(false);
  const [proofBusy, setProofBusy] = useState(false);
  const imageBusy = proofBusy || reading || inserting || !!cropFiles;
  useEffect(() => {
    onAttachmentBusy?.(imageBusy);
    return () => onAttachmentBusy?.(false);
  }, [imageBusy, onAttachmentBusy]);
  const [photoError, setPhotoError] = useState('');
  const [keepPhoto, setKeepPhoto] = useState(false);
  const photoRequest = useRef<AbortController>();
  const proof = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController>();
  const latest = useRef(markdown);
  latest.current = markdown;
  useEffect(() => () => {
    request.current?.abort();
    photoRequest.current?.abort();
  }, []);

  const section = readConclusion(markdown);
  const fields = section?.fields ?? blankConclusion;
  const change = (patch: Partial<Conclusion>) => {
    const current = readConclusion(latest.current)?.fields ?? blankConclusion;
    const updated = writeConclusion(latest.current, { ...current, ...patch });
    latest.current = updated;
    onChange(updated);
  };
  const recognizePhoto = async (file: Blob) => {
    const controller = new AbortController();
    photoRequest.current?.abort();
    photoRequest.current = controller;
    setPhoto(file);
    setRecognized(undefined);
    setKeepPhoto(false);
    setPhotoError('');
    setReading(true);
    try {
      const text = await transcribeHandwriting(file, controller.signal, 'conclusion');
      if (controller.signal.aborted) return;
      if (text.trim()) setRecognized(text);
      else setPhotoError('没有识别到文字，可以换图或自己输入。');
    } catch (e) {
      if (!controller.signal.aborted) setPhotoError(explainError(e));
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  };
  const addRecognition = async () => {
    if (!photo || !recognized?.trim() || reading || inserting) return;
    setInserting(true);
    try {
      const original = keepPhoto ? '![结论原图](img:' + await putImage(id, await compressImage(photo, 1600)) + ')' : '';
      const current = readConclusion(latest.current)?.fields.conclusion ?? '';
      change({ conclusion: [current.trimEnd(), recognized.trim(), original].filter(Boolean).join('\n\n') });
      setPhoto(undefined);
      setRecognized(undefined);
      setEditConclusion(false);
    } catch (e) {
      setPhotoError(explainError(e));
    } finally {
      setInserting(false);
    }
  };
  const imagesFor = (key: 'proof' | 'conclusion', label: string) =>
    [...new Set([...fields[key].matchAll(/!\[[^\]]*\]\(img:([\w-]+)\)/g)].map(match => match[1]))].map(imageId =>
      <SectionImage key={imageId} label={label} id={imageId}
        onRecognized={key === 'proof' ? text => {
          const current = readConclusion(latest.current)?.fields.proof ?? '';
          change({ proof: insertImageTranscript(current, imageId, text) });
        } : undefined}
        remove={() => {
          const current = readConclusion(latest.current)?.fields[key] ?? '';
          change({ [key]: current.replace(new RegExp('!\\[[^\\]\\n]*\\]\\(img:' + imageId + '\\)', 'g'), '') });
        }} />

    );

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
      <div className="row wrap">
        <strong>结论</strong>
        {fields.conclusion.trim() && <button type="button" className="small ghost" onClick={() => setEditConclusion(!editConclusion)}>
          {editConclusion ? '预览结论' : '编辑结论'}
        </button>}
      </div>
      {editConclusion || !fields.conclusion.trim()
        ? <textarea className="secondary-field" aria-label="结论" rows={7} value={fields.conclusion}
          onChange={e => { setEditConclusion(true); change({ conclusion: e.target.value }); }} placeholder="写公式或规律" />
        : <div className="transcript-preview"><NoteView markdown={fields.conclusion} /></div>}

      <label className="btn small">
        拍照／上传识别结论
        <input type="file" accept="image/*" disabled={inserting} hidden aria-label="上传结论图片" onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) setCropFiles([file]);
        }} />
      </label>
      {cropFiles && <ShotCropper files={cropFiles} forRecognition onCancel={() => setCropFiles(undefined)}
        onDone={([file]) => { setCropFiles(undefined); if (file) void recognizePhoto(file); }} />}
      {photo && <section aria-label="结论图片识别">
        {reading && <span role="status">正在处理图片…</span>}
        {photoError && <p role="status">{photoError}</p>}
        {recognized !== undefined && <>
          <TranscriptPreview label="核对识别文字" text={recognized} onChange={setRecognized} />
          <label className="check small"><input type="checkbox" checked={keepPhoto} onChange={e => setKeepPhoto(e.target.checked)} />保留这次识别的图片</label>
          <button type="button" disabled={reading || inserting || !recognized?.trim()} onClick={addRecognition}>加入结论</button>
        </>}
        {recognized === undefined && !reading && <button type="button" onClick={() => recognizePhoto(photo)}>重试识别</button>}
        <button type="button" className="ghost" disabled={inserting} onClick={() => {
          photoRequest.current?.abort();
          setPhoto(undefined);
          setRecognized(undefined);
          setReading(false);
        }}>取消识别</button>
      </section>}
      <div className="row wrap">{imagesFor('conclusion', '结论图片')}</div>
      <label>适用条件／使用场景<textarea className="secondary-field" aria-label="适用条件" rows={2} value={fields.conditions}
        onChange={e => change({ conditions: e.target.value })} placeholder="何时能用、不能用，有哪些限制" /></label>
      <button type="button" className="small" disabled={busy} onClick={suggest}>{busy ? '正在查找建议…' : 'AI 建议结论和条件'}</button>
      {error && <p role="status">{error}</p>}
      {suggestion && <section aria-label="AI 建议">
        <NoteView markdown={(suggestion.conclusion ? '**结论** ' + suggestion.conclusion : '') + '\n\n' + (suggestion.conditions ? '**适用条件** ' + suggestion.conditions : '')} />
        <button type="button" className="small" onClick={() => {
          change({
            ...(suggestion.conclusion && { conclusion: [
              suggestion.conclusion,
              ...((readConclusion(latest.current)?.fields.conclusion ?? '').match(/!\[[^\]]*\]\(img:[\w-]+\)/g) ?? []),
            ].join('\n\n') }),
            ...(suggestion.conditions && { conditions: suggestion.conditions }),
          });
          setSuggestion(undefined);
        }}>采用结论和条件建议</button>
        <button type="button" className="small ghost" onClick={() => setSuggestion(undefined)}>关闭建议</button>
      </section>}
      <label>证明／推导<textarea className="secondary-field" ref={proof} aria-label="证明／推导" rows={9} value={fields.proof}
        onChange={e => change({ proof: e.target.value })} placeholder="写自己的推导，或保存你选定的正式证明" /></label>
      <RichToolbar ta={proof} value={fields.proof} onChange={value => change({ proof: value })} ownerId={id} onAttachmentBusy={setProofBusy} />
      <div className="row wrap">{imagesFor('proof', '证明图片')}</div>
    </>}
  </details>;
}
