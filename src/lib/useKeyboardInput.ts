import { useEffect } from 'react';

const keyboardTypes = new Set(['text', 'search', 'email', 'password', 'tel', 'url', 'number']);

/** Pencil 点文字框时在原生触摸事件里同步聚焦，让键盘接到被点的框。 */
export function useKeyboardInput() {
  useEffect(() => {
    const focusField = (event: TouchEvent) => {
      const touch = event.changedTouches[0] as (Touch & { touchType?: string }) | undefined;
      if (touch?.touchType !== 'stylus' || !(event.target instanceof Element)) return;
      const field = event.target.closest<HTMLElement>('input, textarea, [contenteditable]');
      if (!field) return;
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        if (field.readOnly || field.matches(':disabled')) return;
        if (field instanceof HTMLInputElement && !keyboardTypes.has(field.type)) return;
      } else if (!field.isContentEditable) return;

      event.preventDefault();
      field.focus();
    };
    document.addEventListener('touchstart', focusField, { capture: true, passive: false });
    return () => document.removeEventListener('touchstart', focusField, true);
  }, []);
}
