import { useState } from 'react';
import { transcribeAnswer, transcribeHandwriting } from '../lib/ai';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import MathText from './MathText';
import PhotoCropper from './PhotoCropper';

export interface KeyResult {
  answer: string;
  markdown: string;
}

export default function AnswerInput({
  value,
  onChange,
  kind,
  stemHint = '',
  onPhoto,
  onKeyResult,
  onBusy,
  placeholder,
  rows = 2,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  /** key = 标准答案（AI 识别时提取最终答案）；mine = 我的解答（原样转写） */
  kind: 'key' | 'mine';
  stemHint?: string;
  /** 拍照的图也保存下来 */
  onPhoto?: (b: Blob) => void | Promise<void>;
  onBusy?: (busy:boolean)=>void;
  /** 识别出标准答案后由上层决定怎么填（例如选择题直接点亮字母） */
  onKeyResult?: (r: KeyResult) => void;
  placeholder?: string;
  rows?: number;
  label?: string;
}) {
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const append = (t: string) => onChange(value.trim() ? `${value.trimEnd()}\n${t}` : t);

  const recognize = async (b: Blob) => {
    setBusy('识别照片…');
    onBusy?.(true);
    setErr('');
    try {
      await onPhoto?.(b);
      if (kind === 'key') {
        const r = await transcribeAnswer(b, stemHint);
        if (onKeyResult) onKeyResult(r);
        else append([r.answer && `答案：${r.answer}`, r.markdown].filter(Boolean).join('\n'));
      } else append(await transcribeHandwriting(b));
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy('');
      onBusy?.(false);
    }
  };

  return (
    <div>
      <MathText
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        rows={rows}
        label={label}
        tools={
          <>
            <label className="chip">
              📷 拍照
              <input
                type="file"
                disabled={!!busy}
                accept="image/*"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) setPhoto(await compressImage(f));
                }}
              />
            </label>
            {busy && <span className="muted small">{busy}</span>}
          </>
        }
      />
      {err && <p className="err">{err}</p>}
      {photo && (
        <PhotoCropper
          src={photo}
          title={kind === 'key' ? '框出这道题的答案' : '框出解答'}
          onCancel={() => setPhoto(null)}
          onDone={(b) => {
            setPhoto(null);
            recognize(b);
          }}
        />
      )}
    </div>
  );
}
