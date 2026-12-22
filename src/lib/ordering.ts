/**
 * 过程排序（生物）：已经拆好的过程步骤打乱，要求排回正确顺序。
 * 步骤来源：错题的 steps（按采分点批改后自动存，或自己填），Note 里的有序列表（1. 2. 3.）。
 */
/** Markdown 里的有序列表（至少 3 步，最多 10 步）；每个列表一组 */
export function orderedLists(md: string): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  const flush = () => {
    if (cur.length >= 3 && cur.length <= 10) out.push(cur);
    cur = [];
  };
  for (const line of md.split('\n')) {
    const m = line.match(/^\s{0,3}\d{1,2}[.)、]\s+(.+)$/);
    if (m) cur.push(m[1].replace(/\*\*/g, '').trim());
    else if (line.trim() && !/^\s{2,}/.test(line)) flush();
  }
  flush();
  return out;
}
/** 箭头写法也算：「A → B → C」 */
export function arrowSteps(text: string): string[] {
  const xs = text.split(/\s*(?:→|->|⟶|=>)\s*/).map((x) => x.trim()).filter(Boolean);
  return xs.length >= 3 && xs.length <= 10 ? xs : [];
}
/** 打乱（按 seed 固定），保证不是原顺序 */
export function shuffled<T>(xs: T[], seed: number): number[] {
  const idx = xs.map((_, i) => i);
  let s = (seed * 9301 + 49297) % 233280 || 7;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280), s / 233280);
  for (let t = 0; t < 4; t++) {
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    if (idx.some((x, i) => x !== i)) break;
  }
  if (idx.every((x, i) => x === i) && idx.length > 1) [idx[0], idx[1]] = [idx[1], idx[0]];
  return idx;
}
/** 排的顺序（原序号的列表）对了几个位置；全对返回 true */
export function orderResult(order: number[]): { right: boolean[]; ok: boolean } {
  const right = order.map((x, i) => x === i);
  return { right, ok: right.every(Boolean) };
}
