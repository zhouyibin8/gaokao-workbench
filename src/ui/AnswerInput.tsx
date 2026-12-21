/**
 * 答案 / 解答输入：三种方式都可以——
 *  ∑ 公式键盘（可视化，不用打 LaTeX）、✍️ 手写（Apple Pencil，AI 识别）、📷 拍照（先裁剪，AI 识别）。
 */
import { useState } from 'react';
import { transcribeAnswer, transcribeHandwriting } from '../lib/ai';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import HandwritePad from './HandwritePad';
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
  onPhoto?: (b: Blob) => void;
  /** 识别出标准答案后由上层决定怎么填（例如选择题直接点亮字母） */
  onKeyResult?: (r: KeyResult) => void;
  placeholder?: string;
  rows?: number;
  label?: string;
}) {
  const [pad, setPad] = useState(false);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const append = (t: string) => onChange(value.trim() ? `${value.trimEnd()}\n${t}` : t);

  const recognize = async (b: Blob, how: string) => {
    setBusy(`识别${how}…`);
    setErr('');
    try {
      if (kind === 'key') {
        const r = await transcribeAnswer(b, stemHint);
        if (onKeyResult) onKeyResult(r);
        else append([r.answer && `答案：${r.answer}`, r.markdown].filter(Boolean).join('\n'));
      } else append(await transcribeHandwriting(b));
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy('');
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
            <button type="button" className="chip" onClick={() => setPad(true)}>
              ✍️ 手写
            </button>
            <label className="chip">
              📷 拍照
              <input
                type="file"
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
      {pad && (
        <HandwritePad
          title={kind === 'key' ? '手写标准答案' : '手写'}
          onCancel={() => setPad(false)}
          onDone={(b) => {
            setPad(false);
            recognize(b, '手写');
          }}
        />
      )}
      {photo && (
        <PhotoCropper
          src={photo}
          title={kind === 'key' ? '框出这道题的答案' : '框出解答'}
          onCancel={() => setPhoto(null)}
          onDone={(b) => {
            setPhoto(null);
            onPhoto?.(b);
            recognize(b, '照片');
          }}
        />
      )}
    </div>
  );
}
