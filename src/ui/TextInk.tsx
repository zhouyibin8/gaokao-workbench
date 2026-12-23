/**
 * 文字框的输入方式（全站）：
 *  - 默认用系统键盘：Apple Pencil 点到文字框，也当成普通点按，弹出键盘，不进 iPad「随手写」。
 *    想让 Pencil 直接写进框里，在设置里打开；标了 data-scribble 的框一直可以直接写（现在没有框用它）。
 *  - 要手写时点框右上角的 ✍️：弹出手写板，写完 AI 识别成文字，插到光标处。标了 data-noink 的框（单词本、单词复习）不放 ✍️，只用键盘。
 */
import { useEffect, useRef, useState } from 'react';
import { transcribeHandwriting } from '../lib/ai';
import { explainError } from '../lib/llm';
import HandwritePad from './HandwritePad';

export const SCRIBBLE_KEY = 'pencilScribble';
export const scribbleOn = () => localStorage.getItem(SCRIBBLE_KEY) === '1';

const TEXT_TYPES = new Set(['text', 'search', '']);
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

/** 能打字的框（不含数字、日期、文件等） */
export function textField(t: EventTarget | null): Field | null {
  if (!(t instanceof HTMLElement)) return null;
  const el = t.closest('input, textarea, [contenteditable="true"], [contenteditable=""]') as Field | null;
  if (!el) return null;
  if (el instanceof HTMLInputElement && (!TEXT_TYPES.has(el.getAttribute('type') || '') || el.readOnly || el.disabled)) return null;
  if (el instanceof HTMLTextAreaElement && (el.readOnly || el.disabled)) return null;
  return el;
}

/** 往框里插文字（React 受控框也能收到 onChange） */
export function insertInto(el: Field, text: string, range: Range | null, sel: [number, number] | null) {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const [a, b] = sel || [el.value.length, el.value.length];
    const v = el.value.slice(0, a) + text + el.value.slice(b);
    const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.focus();
    el.setSelectionRange(a + text.length, a + text.length);
  } else {
    el.focus();
    const s = window.getSelection();
    if (range && s) {
      s.removeAllRanges();
      s.addRange(range);
    }
    document.execCommand('insertText', false, text);
  }
}

/** ✍️ 放在框里靠右：单行框竖直居中，多行框放右上角 */
const spot = (r: DOMRect) => ({ x: r.right - 38, y: r.height < 64 ? r.top + (r.height - 32) / 2 : r.top + 6 });

export default function TextInk() {
  const [field, setField] = useState<Field | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [pad, setPad] = useState(false);
  const [busy, setBusy] = useState('');
  const target = useRef<{ el: Field; range: Range | null; sel: [number, number] | null } | null>(null);

  // Pencil 点文字框：默认当普通点按（弹键盘），不进 iPad「随手写」。
  // 标了 data-noink 的框（查词、单词本、单词复习）**永远**只用系统键盘，不受设置里的总开关影响——
  // 这些框要的是打字，不是手写。
  useEffect(() => {
    const wantKeyboard = (el: Field) => !!el.closest('[data-noink]');
    const penField = (e: Event): Field | null => {
      const touch = (e as TouchEvent).touches?.[0] as (Touch & { touchType?: string }) | undefined;
      const pen = e.type.startsWith('pointer') ? (e as PointerEvent).pointerType === 'pen' : touch?.touchType === 'stylus';
      if (!pen) return null;
      const el = textField(e.target);
      if (!el || el.closest('[data-scribble]')) return null;
      if (!wantKeyboard(el) && scribbleOn()) return null;
      return el;
    };
    const block = (e: Event) => {
      const el = penField(e);
      if (!el) return;
      // pointerdown 只拦 data-noink 的框：普通框里 Pencil 点一下还要能定位光标
      if (e.type.startsWith('pointer') && !wantKeyboard(el)) return;
      e.preventDefault();
      el.focus();
    };
    document.addEventListener('touchstart', block, { capture: true, passive: false });
    document.addEventListener('pointerdown', block, { capture: true });
    return () => {
      document.removeEventListener('touchstart', block, { capture: true });
      document.removeEventListener('pointerdown', block, { capture: true });
    };
  }, []);

  // 跟着获得焦点的文字框放 ✍️
  useEffect(() => {
    const place = (el: Field | null) => {
      if (!el || !el.isConnected) return setPos(null);
      const r = el.getBoundingClientRect();
      if (r.width < 120 || r.bottom < 0 || r.top > window.innerHeight) return setPos(null);
      setPos(spot(r));
    };
    const onIn = (e: FocusEvent) => {
      const el = textField(e.target);
      if (!el || el.closest('[data-noink]')) return;
      setField(el);
      place(el);
    };
    const onOut = () =>
      setTimeout(() => {
        const a = document.activeElement;
        if (!textField(a)) {
          setField(null);
          setPos(null);
        }
      }, 120);
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    return () => {
      document.removeEventListener('focusin', onIn);
      document.removeEventListener('focusout', onOut);
    };
  }, []);
  useEffect(() => {
    if (!field) return;
    const re = () => {
      const r = field.getBoundingClientRect();
      setPos(field.isConnected && r.bottom > 0 ? spot(r) : null);
    };
    window.addEventListener('scroll', re, true);
    window.addEventListener('resize', re);
    window.visualViewport?.addEventListener('resize', re);
    const ro = new ResizeObserver(re);
    ro.observe(field);
    return () => {
      window.removeEventListener('scroll', re, true);
      window.removeEventListener('resize', re);
      window.visualViewport?.removeEventListener('resize', re);
      ro.disconnect();
    };
  }, [field]);

  const open = () => {
    if (!field) return;
    const s = window.getSelection();
    target.current = {
      el: field,
      range: !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && s?.rangeCount ? s.getRangeAt(0).cloneRange() : null,
      sel: field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? [field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length] : null,
    };
    (document.activeElement as HTMLElement | null)?.blur(); // 收起键盘
    setPad(true);
  };

  return (
    <>
      {pos && !pad && (
        <button
          type="button"
          className="textink-btn no-print"
          style={{ left: pos.x, top: pos.y }}
          aria-label="手写输入"
          title="手写，写完识别成文字"
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={open}
        >
          ✍️
        </button>
      )}
      {busy && <div className="textink-toast no-print">{busy}</div>}
      {pad && (
        <HandwritePad
          title="手写输入"
          doneLabel="转成文字"
          onCancel={() => {
            setPad(false);
            target.current?.el.focus();
          }}
          onDone={async (png) => {
            setPad(false);
            const t = target.current;
            if (!t) return;
            setBusy('识别手写…');
            try {
              insertInto(t.el, await transcribeHandwriting(png), t.range, t.sel);
              setBusy('');
            } catch (e) {
              setBusy(explainError(e));
              setTimeout(() => setBusy(''), 4000);
            }
          }}
        />
      )}
    </>
  );
}
