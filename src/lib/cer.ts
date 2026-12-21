/**
 * 字符错误率（CER）与逐字差异，用于评估转写准确率。
 * CER = 编辑距离 / 参考文本字数。参考文本由 Berry 照原稿逐字录入（包括学生的错别字）。
 */
export interface NormalizeOpts {
  ignoreWhitespace?: boolean;
  /** 把全角/半角标点统一，避免中英文标点差异被算成错误 */
  unifyPunct?: boolean;
}

const PUNCT_MAP: Record<string, string> = {
  '，': ',', '。': '.', '：': ':', '；': ';', '！': '!', '？': '?', '（': '(', '）': ')',
  '“': '"', '”': '"', '‘': "'", '’': "'", '、': ',',
};

export function normalize(s: string, o: NormalizeOpts = {}): string {
  let t = s.normalize('NFKC');
  if (o.unifyPunct) t = Array.from(t).map((c) => PUNCT_MAP[c] ?? c).join('');
  if (o.ignoreWhitespace) t = t.replace(/\s+/g, '');
  return t;
}

export type DiffOp = { op: 'eq' | 'del' | 'ins' | 'sub'; ref: string; hyp: string };

/** 按字切分，但把【?】当成一个整体（它代表一个看不清的字） */
export function tokenize(s: string): string[] {
  return s.match(/【[?？]】|[\s\S]/gu) || [];
}

export function charDiff(ref: string, hyp: string): { distance: number; ops: DiffOp[] } {
  const a = tokenize(ref);
  const b = tokenize(hyp);
  const n = a.length;
  const m = b.length;
  const W = m + 1;
  const d = new Uint32Array((n + 1) * (m + 1));
  for (let i = 0; i <= n; i++) d[i * W] = i;
  for (let j = 0; j <= m; j++) d[j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i * W + j] = Math.min(d[(i - 1) * W + j] + 1, d[i * W + j - 1] + 1, d[(i - 1) * W + j - 1] + cost);
    }
  }
  const ops: DiffOp[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i * W + j] === d[(i - 1) * W + j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) {
      ops.push({ op: a[i - 1] === b[j - 1] ? 'eq' : 'sub', ref: a[i - 1], hyp: b[j - 1] });
      i--;
      j--;
    } else if (i > 0 && d[i * W + j] === d[(i - 1) * W + j] + 1) {
      ops.push({ op: 'del', ref: a[i - 1], hyp: '' });
      i--;
    } else {
      ops.push({ op: 'ins', ref: '', hyp: b[j - 1] });
      j--;
    }
  }
  ops.reverse();
  return { distance: d[n * W + m], ops };
}

/** 把相邻同类操作合并，便于显示 */
export function mergeOps(ops: DiffOp[]): DiffOp[] {
  const out: DiffOp[] = [];
  for (const o of ops) {
    const last = out[out.length - 1];
    if (last && last.op === o.op) {
      last.ref += o.ref;
      last.hyp += o.hyp;
    } else out.push({ ...o });
  }
  return out;
}

export function cer(ref: string, hyp: string, o: NormalizeOpts = { ignoreWhitespace: true, unifyPunct: true }) {
  const r = normalize(ref, o);
  const h = normalize(hyp, o);
  const { distance, ops } = charDiff(r, h);
  const refLen = tokenize(r).length;
  return { cer: refLen ? distance / refLen : 0, distance, refLen, ops: mergeOps(ops) };
}

export function countUnclear(s: string): number {
  return (s.match(/【\?】|【？】/g) || []).length;
}
