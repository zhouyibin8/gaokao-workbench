import type { Mistake } from './types';
import type { Box } from './imageproc';
type Key = Mistake['answerKey'];
export function answerOrigin(key: Key) {
  if (key.status === '稍后补') return '暂缺';
  return [key.origin || '来源未标注', key.confirmed ? '已核对' : key.confirmed === false ? '未核对，请独立验证' : '核对状态未知'].join(
    ' · ',
  );
}
export function readKey(key: Key, r: { answer: string; markdown: string }, count: number): Key {
  const letters = r.answer.replace(/[\s,，、]/g, '').toUpperCase();
  const isChoice = /^[A-H]{1,8}$/.test(letters) && [...letters].every((x) => x.charCodeAt(0) - 65 < count);
  const keep = !!key.choice?.length;
  const markdown = [key.markdown?.trim(), (!isChoice || keep) && r.answer ? '答案：' + r.answer : '', r.markdown]
    .filter(Boolean)
    .join('\n\n');
  return {
    status: '已录入',
    origin: '照片转写',
    confirmed: false,
    choice: isChoice && !keep ? [...letters].sort() : key.choice,
    markdown: markdown || undefined,
  };
}
export function overlaps(a: Box | null | undefined, b: Box | null | undefined) {
  return !!a && !!b && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}
