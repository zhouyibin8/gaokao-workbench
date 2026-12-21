/**
 * 自动裁剪与图形增强。
 * - AI 返回的框是 0–1000 的归一化坐标 [x1, y1, x2, y2]。
 * - 图形（几何图、电路图、装置图、坐标图）做「扫描增强」：灰度化、去灰底、拉对比度、
 *   去掉红笔和蓝笔痕迹，存 PNG（线条清晰、文件小）；照片类内容 PNG 反而大时自动改存 JPEG。
 */

export type Box = [number, number, number, number]; // 0–1000

export function clampBox(b: unknown): Box | null {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  let [x1, y1, x2, y2] = b.map((x) => Math.max(0, Math.min(1000, x)));
  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];
  if (x2 - x1 < 10 || y2 - y1 < 10) return null; // 太小，多半是错的
  return [x1, y1, x2, y2];
}

/** 四周留一点边（默认 1.5%） */
export function padBox(b: Box, pad = 15): Box {
  return [Math.max(0, b[0] - pad), Math.max(0, b[1] - pad), Math.min(1000, b[2] + pad), Math.min(1000, b[3] + pad)];
}

export function boxToPixels(b: Box, w: number, h: number) {
  const x = Math.round((b[0] / 1000) * w);
  const y = Math.round((b[1] / 1000) * h);
  return { x, y, w: Math.max(1, Math.round(((b[2] - b[0]) / 1000) * w)), h: Math.max(1, Math.round(((b[3] - b[1]) / 1000) * h)) };
}

function percentile(hist: Uint32Array, total: number, p: number): number {
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= total * p) return i;
  }
  return 255;
}

/**
 * 原地增强 RGBA 像素：红/蓝笔迹变白，灰度化，把纸面底色拉成纯白、线条拉黑。
 * 返回是否像「线条图」（大部分像素是白底），供选择保存格式参考。
 */
export function enhancePixels(d: Uint8ClampedArray, removeInk = true): { lineArt: boolean } {
  const n = d.length / 4;
  const gray = new Uint8ClampedArray(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const r = d[i * 4];
    const g = d[i * 4 + 1];
    const b = d[i * 4 + 2];
    let v = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    if (removeInk) {
      const isRed = r > 120 && r - Math.max(g, b) > 50;
      const isBlue = b > 90 && b - Math.max(r, g) > 35;
      if (isRed || isBlue) v = 255;
    }
    gray[i] = v;
    hist[v]++;
  }
  const paper = Math.max(percentile(hist, n, 0.6), 60); // 大部分像素是纸
  const ink = Math.min(percentile(hist, n, 0.02), paper - 40);
  const span = Math.max(1, paper - 12 - ink);
  let white = 0;
  for (let i = 0; i < n; i++) {
    let v = ((gray[i] - ink) / span) * 255;
    v = v >= 235 ? 255 : v < 0 ? 0 : v;
    if (v === 255) white++;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  return { lineArt: white / n > 0.6 };
}

/** 彩色像素占比（排除接近灰色的像素）。彩图（如生物彩色示意图）不做灰度增强 */
export function colorfulFraction(d: Uint8ClampedArray): number {
  const n = d.length / 4;
  let c = 0;
  for (let i = 0; i < n; i += 4) {
    const r = d[i * 4];
    const g = d[i * 4 + 1];
    const b = d[i * 4 + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    if (mx > 40 && (mx - mn) / mx > 0.3) c++;
  }
  return c / Math.ceil(n / 4);
}

async function loadBitmap(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return img;
}

export async function imageSize(blob: Blob): Promise<{ w: number; h: number }> {
  const img = await loadBitmap(blob);
  return { w: img.naturalWidth, h: img.naturalHeight };
}

function toBlob(c: HTMLCanvasElement, type: string, q?: number): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('图片编码失败'))), type, q));
}

export interface CropOptions {
  /** 图形增强并优先存 PNG */
  figure?: boolean;
  removeInk?: boolean;
  /** 线条图太小时放大，打印更清楚 */
  minEdge?: number;
  /** 彩色内容多（>15%）时保留原色，不做增强（用于从相册插入的图） */
  keepColor?: boolean;
}

/** 按框裁剪。题目、解答区域存 JPEG；图形增强后在 PNG/JPEG 里选更合适的 */
export async function cropBlob(src: Blob, box: Box, opt: CropOptions = {}): Promise<Blob> {
  const img = await loadBitmap(src);
  const p = boxToPixels(box, img.naturalWidth, img.naturalHeight);
  const scale = opt.figure && opt.minEdge && Math.max(p.w, p.h) < opt.minEdge ? Math.min(2, opt.minEdge / Math.max(p.w, p.h)) : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(p.w * scale);
  c.height = Math.round(p.h * scale);
  const ctx = c.getContext('2d', { willReadFrequently: !!opt.figure })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, p.x, p.y, p.w, p.h, 0, 0, c.width, c.height);
  try {
    if (!opt.figure) return await toBlob(c, 'image/jpeg', 0.88);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    if (opt.keepColor && colorfulFraction(data.data) > 0.15) return await toBlob(c, 'image/jpeg', 0.9);
    const { lineArt } = enhancePixels(data.data, opt.removeInk ?? true);
    ctx.putImageData(data, 0, 0);
    const png = await toBlob(c, 'image/png');
    if (lineArt) return png;
    const jpg = await toBlob(c, 'image/jpeg', 0.9);
    return png.size <= jpg.size * 1.5 ? png : jpg;
  } finally {
    c.width = c.height = 0;
  }
}
