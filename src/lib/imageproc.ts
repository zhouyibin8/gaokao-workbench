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

/** 把照片上的框换算成「题目区域」里的相对坐标（0–1000），超出部分截掉 */
export function relativeBox(inner: Box, outer: Box): Box | null {
  const w = outer[2] - outer[0];
  const h = outer[3] - outer[1];
  if (w <= 0 || h <= 0) return null;
  const r = (v: number, o: number, len: number) => Math.max(0, Math.min(1000, ((v - o) / len) * 1000));
  const b: Box = [r(inner[0], outer[0], w), r(inner[1], outer[1], h), r(inner[2], outer[0], w), r(inner[3], outer[1], h)];
  return b[2] - b[0] > 5 && b[3] - b[1] > 5 ? b : null;
}

/** 在图上画蓝框并标「图1」「图2」，告诉模型哪个图是几号。start：起始编号（分页时接着上一页）；null 的框跳过但占号 */
export async function drawLabeledBoxes(src: Blob, boxes: (Box | null)[], start = 1): Promise<Blob> {
  if (!boxes.some(Boolean)) return src;
  const img = await loadBitmap(src);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const lw = Math.max(3, Math.round(c.width / 300));
  const fs = Math.max(20, Math.round(c.width / 28));
  boxes.forEach((b, i) => {
    if (!b) return;
    const p = boxToPixels(b, c.width, c.height);
    ctx.strokeStyle = '#1d4ed8';
    ctx.lineWidth = lw;
    ctx.strokeRect(p.x, p.y, p.w, p.h);
    ctx.font = `bold ${fs}px sans-serif`;
    const label = `图${i + start}`;
    const tw = ctx.measureText(label).width + fs * 0.4;
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(p.x, Math.max(0, p.y - fs * 1.2), tw, fs * 1.2);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, p.x + fs * 0.2, Math.max(fs, p.y - fs * 0.25));
  });
  try {
    return await toBlob(c, 'image/jpeg', 0.88);
  } finally {
    c.width = c.height = 0;
  }
}

/** 顺时针旋转 90° 的倍数 */
export async function rotateBlob(src: Blob, quarterTurns: number): Promise<Blob> {
  const q = ((quarterTurns % 4) + 4) % 4;
  if (!q) return src;
  const img = await loadBitmap(src);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const c = document.createElement('canvas');
  c.width = q % 2 ? h : w;
  c.height = q % 2 ? w : h;
  const ctx = c.getContext('2d')!;
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((q * Math.PI) / 2);
  ctx.drawImage(img, -w / 2, -h / 2);
  try {
    return await toBlob(c, 'image/jpeg', 0.9);
  } finally {
    c.width = c.height = 0;
  }
}

/** 几张图竖着拼成一张（分页的题目、跨页的解答），宽度统一，中间留白 */
export async function stackBlobs(srcs: Blob[]): Promise<Blob> {
  if (srcs.length === 1) return srcs[0];
  const imgs = [];
  for (const s of srcs) imgs.push(await loadBitmap(s));
  const w = Math.min(2000, Math.max(...imgs.map((i) => i.naturalWidth)));
  const gap = Math.round(w / 40);
  const hs = imgs.map((i) => Math.round((i.naturalHeight * w) / i.naturalWidth));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = hs.reduce((a, b) => a + b, 0) + gap * (imgs.length - 1);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  let y = 0;
  imgs.forEach((i, k) => {
    ctx.drawImage(i, 0, y, w, hs[k]);
    y += hs[k] + gap;
  });
  try {
    return await toBlob(c, 'image/jpeg', 0.88);
  } finally {
    c.width = c.height = 0;
  }
}

/** 像素的色相（0–360）、饱和度、明度（0–1） */
function hsv(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, mx ? d / mx : 0, mx / 255];
}

/**
 * 去红笔 / 去蓝笔：按色相把红色（老师批改）或蓝色（自己的笔迹）像素刷成纸色。黑色印刷字饱和度低，不受影响。
 * 只换颜色像素，不做灰度化，照片其它部分保持原样。返回改了多少像素。
 */
export function stripInkPixels(d: Uint8ClampedArray, opt: { red?: boolean; blue?: boolean }, paper: [number, number, number] = [255, 255, 255], width = 0): number {
  const n = d.length / 4;
  const mask = new Uint8Array(n);
  let hit = 0;
  for (let i = 0; i < n; i++) {
    const [h, s, v] = hsv(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    if (s < 0.22 || v < 0.18) continue;
    if ((opt.red && (h <= 20 || h >= 330)) || (opt.blue && h >= 190 && h <= 260)) {
      mask[i] = 1;
      hit++;
    }
  }
  // 笔画边缘的淡色像素（抗锯齿、洇开）饱和度不够，向外扩几个像素一起刷掉；深色像素（印刷字）不动
  const out = width > 0 ? new Uint8Array(mask) : mask;
  if (width > 0) {
    for (let i = 0; i < n; i++) {
      if (!mask[i]) continue;
      const x = i % width;
      const y = (i - x) / width;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || xx >= width || yy < 0) continue;
          const j = yy * width + xx;
          if (j >= n || out[j]) continue;
          const lum = 0.299 * d[j * 4] + 0.587 * d[j * 4 + 1] + 0.114 * d[j * 4 + 2];
          if (lum > 110) out[j] = 1;
        }
    }
  }
  for (let i = 0; i < n; i++) {
    if (!out[i]) continue;
    d[i * 4] = paper[0];
    d[i * 4 + 1] = paper[1];
    d[i * 4 + 2] = paper[2];
  }
  return hit;
}

/** 纸的颜色：亮度最高的一批像素的平均（拍照的纸往往偏灰偏黄，刷成纯白会很扎眼） */
function paperColor(d: Uint8ClampedArray): [number, number, number] {
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 16) hist[Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])]++;
  const total = hist.reduce((a, b) => a + b, 0);
  let acc = 0;
  let cut = 255;
  for (; cut > 0 && acc < total * 0.3; cut--) acc += hist[cut];
  let r = 0, g = 0, b = 0, k = 0;
  for (let i = 0; i < d.length; i += 16) {
    if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] >= cut) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
      k++;
    }
  }
  return k ? [Math.round(r / k), Math.round(g / k), Math.round(b / k)] : [255, 255, 255];
}

export async function stripInkBlob(src: Blob, opt: { red?: boolean; blue?: boolean }): Promise<Blob> {
  if (!opt.red && !opt.blue) return src;
  const img = await loadBitmap(src);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  try {
    const data = ctx.getImageData(0, 0, c.width, c.height);
    stripInkPixels(data.data, opt, paperColor(data.data), c.width);
    ctx.putImageData(data, 0, 0);
    return await toBlob(c, 'image/jpeg', 0.9);
  } finally {
    c.width = c.height = 0;
  }
}

/** 套索：只留圈里的部分（圈外刷白），再裁到圈的外接框。pts 是 0–1000 坐标 */
export async function lassoBlob(src: Blob, pts: [number, number][]): Promise<Blob> {
  const img = await loadBitmap(src);
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const xs = pts.map((p) => (p[0] / 1000) * W);
  const ys = pts.map((p) => (p[1] / 1000) * H);
  const pad = 8;
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - pad));
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - pad));
  const x1 = Math.min(W, Math.ceil(Math.max(...xs) + pad));
  const y1 = Math.min(H, Math.ceil(Math.max(...ys) + pad));
  const c = document.createElement('canvas');
  c.width = Math.max(1, x1 - x0);
  c.height = Math.max(1, y1 - y0);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.save();
  ctx.beginPath();
  xs.forEach((x, i) => (i ? ctx.lineTo(x - x0, ys[i] - y0) : ctx.moveTo(x - x0, ys[i] - y0)));
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(img, -x0, -y0);
  ctx.restore();
  try {
    return await toBlob(c, 'image/jpeg', 0.88);
  } finally {
    c.width = c.height = 0;
  }
}
