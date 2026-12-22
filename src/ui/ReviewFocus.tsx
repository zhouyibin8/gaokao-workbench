/**
 * 复习聚焦：多问大题只重做卡住的那一问（或只列第一步方程），省时间。
 * 存在 Mistake.reviewFocus；复习时题干里对应的小问高亮，其他小问变淡，AI 判卷也只看这一部分。
 */
import { useState } from 'react';
import { patchMistake } from '../lib/mistakes';
import type { Mistake } from '../lib/types';

const ROMAN = 'ⅠⅡⅢⅣⅤⅥⅦⅧ';
/** 题干里的小问编号：(1)(2)(3) 或 (Ⅰ)(Ⅱ)，按出现顺序去重 */
export function subParts(stem: string): string[] {
  const xs = [...stem.matchAll(/[（(]\s*(\d{1,2}|[ⅠⅡⅢⅣⅤⅥⅦⅧ])\s*[)）]/g)].map((m) => m[1]);
  const out: string[] = [];
  for (const x of xs) if (!out.includes(x)) out.push(x);
  // 只有真正按顺序编号的才算小问（避免把公式里的 (2) 当成小问）
  const seq = out.filter((x, i) => x === String(i + 1) || x === ROMAN[i]);
  return seq.length >= 2 ? seq : [];
}
/** 聚焦里指的是第几问（"只重做第(3)问" → "3"），没指就 null */
export function focusPart(focus: string | undefined): string | null {
  if (!focus) return null;
  const m = focus.match(/第\s*[（(]?\s*(\d{1,2}|[ⅠⅡⅢⅣⅤⅥⅦⅧ])\s*[)）]?\s*问/) || focus.match(/[（(]\s*(\d{1,2}|[ⅠⅡⅢⅣⅤⅥⅦⅧ])\s*[)）]/);
  return m ? m[1] : null;
}

/** 复习时：把对应小问的段落标出来（高亮），其他小问变淡 */
export function markFocus(root: HTMLElement | null, part: string | null) {
  if (!root) return;
  const ps = [...root.querySelectorAll<HTMLElement>('p.subq')];
  for (const p of ps) {
    const n = p.textContent?.match(/^\s*[（(]\s*(\d{1,2}|[ⅠⅡⅢⅣⅤⅥⅦⅧ])\s*[)）]/)?.[1];
    p.classList.toggle('focus-on', !!part && n === part);
    p.classList.toggle('focus-off', !!part && !!n && n !== part);
  }
}

export default function ReviewFocusEditor({ m }: { m: Mistake }) {
  const [text, setText] = useState(m.reviewFocus || '');
  const parts = subParts(m.stem.markdown);
  const save = (v: string) => {
    setText(v);
    patchMistake(m.id, (x) => ({ ...x, reviewFocus: v.trim() || undefined }));
  };
  const presets = [...parts.map((p) => `只重做第(${p})问`), '只列第一步方程', '只写关键步骤和结果'];
  return (
    <>
      <p className="muted small">多问的大题，前面几问早就会了的话，复习时只做卡住的那一部分，能省一半时间。</p>
      <div className="row wrap">
        {presets.map((p) => (
          <button key={p} className={`chip ${text === p ? 'on' : ''}`} onClick={() => save(text === p ? '' : p)}>
            {p}
          </button>
        ))}
      </div>
      <div className="row wrap" style={{ marginTop: 8 }}>
        <input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => save(text)} placeholder="自己写，比如：只做第(3)问的临界条件" maxLength={60} style={{ flex: 1, minWidth: 220 }} aria-label="复习聚焦" />
        {text && (
          <button className="ghost small" onClick={() => save('')}>
            不聚焦（整题重做）
          </button>
        )}
      </div>
    </>
  );
}
