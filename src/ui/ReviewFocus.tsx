/**
 * 复习聚焦：多问大题只重做卡住的那一问（或只列第一步方程），省时间。
 * 存在 Mistake.reviewFocus；复习时题干里对应的小问高亮，其他小问变淡，AI 判卷也只看这一部分。
 * 大题分段复习：每个小问分别记「已掌握」（Mistake.partsDone），没手动写聚焦时自动只做没掌握的小问。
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
  return focusParts(focus)[0] ?? null;
}
/** 聚焦里提到的所有小问（"只重做第(2)(3)问" → ["2","3"]） */
export function focusParts(focus: string | undefined): string[] {
  if (!focus) return [];
  const m = focus.match(/第\s*((?:[（(]?\s*(?:\d{1,2}|[ⅠⅡⅢⅣⅤⅥⅦⅧ])\s*[)）]?\s*[、,，和]?\s*)+)问/);
  const src = m ? m[1] : focus;
  const xs = [...src.matchAll(/(\d{1,2}|[ⅠⅡⅢⅣⅤⅥⅦⅧ])/g)].map((x) => x[1]);
  return m ? xs : [...focus.matchAll(/[（(]\s*(\d{1,2}|[ⅠⅡⅢⅣⅤⅥⅦⅧ])\s*[)）]/g)].map((x) => x[1]);
}

/**
 * 大题分段复习：小问分别记掌握状态。手动写了复习聚焦以手动为准；
 * 否则已经掌握了一部分小问时，自动聚焦到还没掌握的那几问。
 */
export function effectiveFocus(m: Pick<Mistake, 'reviewFocus' | 'partsDone' | 'stem'>): { focus?: string; done: string[]; parts: string[] } {
  const parts = subParts(m.stem.markdown);
  const done = (m.partsDone || []).filter((p) => parts.includes(p));
  if (m.reviewFocus) return { focus: m.reviewFocus, done, parts };
  const left = parts.filter((p) => !done.includes(p));
  if (done.length && left.length && left.length < parts.length) return { focus: `只重做第${left.map((p) => `(${p})`).join('')}问`, done, parts };
  return { done, parts };
}
/**
 * 复习后更新已掌握的小问：这次做对的加进去，做错的拿掉。所有小问都掌握了就清空，下次整题做一遍验证。
 */
export function nextPartsDone(parts: string[], before: string[], right: string[], wrong: string[]): string[] | undefined {
  const set = new Set(before.filter((p) => !wrong.includes(p)));
  for (const p of right) set.add(p);
  const out = parts.filter((p) => set.has(p));
  if (!out.length || out.length === parts.length) return undefined;
  return out;
}

/** 复习时：把对应小问的段落标出来（高亮），其他小问变淡 */
export function markFocus(root: HTMLElement | null, part: string | string[] | null) {
  if (!root) return;
  const want = part === null ? [] : Array.isArray(part) ? part : [part];
  const ps = [...root.querySelectorAll<HTMLElement>('p.subq')];
  for (const p of ps) {
    const n = p.textContent?.match(/^\s*[（(]\s*(\d{1,2}|[ⅠⅡⅢⅣⅤⅥⅦⅧ])\s*[)）]/)?.[1];
    p.classList.toggle('focus-on', !!want.length && !!n && want.includes(n));
    p.classList.toggle('focus-off', !!want.length && !!n && !want.includes(n));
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
  const done = (m.partsDone || []).filter((p) => parts.includes(p));
  return (
    <>
      {parts.length >= 2 && (
        <div className="parts-done">
          <span className="small">
            <b>分段复习</b>：已经掌握的小问点亮，复习时只做没掌握的。
          </span>
          <div className="row wrap">
            {parts.map((p) => (
              <button
                key={p}
                className={`chip ${done.includes(p) ? 'on' : ''}`}
                aria-pressed={done.includes(p)}
                onClick={() =>
                  patchMistake(m.id, (x) => {
                    const cur = (x.partsDone || []).filter((q) => parts.includes(q));
                    const next = cur.includes(p) ? cur.filter((q) => q !== p) : [...cur, p];
                    return { ...x, partsDone: next.length ? parts.filter((q) => next.includes(q)) : undefined };
                  })
                }
              >
                第({p})问 {done.includes(p) ? '✓ 已掌握' : '未掌握'}
              </button>
            ))}
          </div>
          {done.length > 0 && !text && <p className="muted small">下次复习：{effectiveFocus(m).focus}</p>}
        </div>
      )}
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
