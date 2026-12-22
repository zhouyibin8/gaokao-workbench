/**
 * 防手掌误触：手写 / 画图的地方默认只认 Apple Pencil（和电脑上的鼠标），手指、手掌碰到不出笔迹。
 * 没有 Pencil 时勾「用手指写」，这个选择全站记住。
 */
import { useState, type PointerEvent as RPointerEvent } from 'react';

const KEY = 'fingerInk';

export function useFingerInk(): [boolean, (v: boolean) => void] {
  const [f, setF] = useState(() => localStorage.getItem(KEY) === '1');
  return [
    f,
    (v: boolean) => {
      setF(v);
      localStorage.setItem(KEY, v ? '1' : '0');
    },
  ];
}

/** 这一下要不要画：笔、鼠标都画；手指只有勾了「用手指写」才画 */
export function inkAccepts(e: PointerEvent | RPointerEvent, finger: boolean): boolean {
  return e.pointerType !== 'touch' || finger;
}

export function FingerToggle({ finger, setFinger, label = '用手指写' }: { finger: boolean; setFinger: (v: boolean) => void; label?: string }) {
  return (
    <label className="check small" title="默认只认 Apple Pencil，手掌碰到不会画上去">
      <input type="checkbox" checked={finger} onChange={(e) => setFinger(e.target.checked)} /> {label}
    </label>
  );
}
