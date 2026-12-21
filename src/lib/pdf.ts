/** pdf.js 封装：课本 PDF 体检（Phase 0）与后续的知识库导入共用。全部在本机运行，不上传。 */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { classifyPdf, findHeadings, inferPageOffset, statText, type Heading, type PageTextStat, type PdfKind } from './pdfAnalysis';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type PDFDoc = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;

export async function openPdf(data: ArrayBuffer): Promise<PDFDoc> {
  const base = import.meta.env.BASE_URL;
  return pdfjs.getDocument({
    data: new Uint8Array(data),
    cMapUrl: `${base}pdfjs/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}pdfjs/standard_fonts/`,
  }).promise;
}

export interface OutlineItem {
  title: string;
  page: number | null;
  depth: number;
}

async function flattenOutline(doc: PDFDoc): Promise<OutlineItem[]> {
  const outline = await doc.getOutline();
  if (!outline) return [];
  const out: OutlineItem[] = [];
  const walk = async (items: any[], depth: number) => {
    for (const it of items) {
      let page: number | null = null;
      try {
        const dest = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest;
        if (Array.isArray(dest) && dest[0]) page = (await doc.getPageIndex(dest[0])) + 1;
      } catch {
        /* 有的目录项没有目标页 */
      }
      out.push({ title: String(it.title || '').trim(), page, depth });
      if (it.items?.length) await walk(it.items, depth + 1);
    }
  };
  await walk(outline, 0);
  return out;
}

export interface PageText {
  page: number;
  lines: string[];
  /** 页眉/页脚区域里的纯数字（印刷页码候选） */
  edgeNumbers: number[];
}

export async function getPageText(doc: PDFDoc, pageNo: number): Promise<PageText> {
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const rows = new Map<number, { x: number; s: string }[]>();
  const edgeNumbers: number[] = [];
  for (const it of tc.items as any[]) {
    if (typeof it.str !== 'string' || !it.str) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    const key = Math.round(y / 3);
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key)!.push({ x, s: it.str });
    const s = it.str.trim();
    if (/^\d{1,3}$/.test(s) && (y < vp.height * 0.1 || y > vp.height * 0.9)) edgeNumbers.push(Number(s));
  }
  const lines = [...rows.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, r]) => r.sort((a, b) => a.x - b.x).map((c) => c.s).join(''))
    .filter((l) => l.trim());
  page.cleanup();
  return { page: pageNo, lines, edgeNumbers };
}

export interface PdfReport {
  fileName: string;
  fileBytes: number;
  numPages: number;
  title?: string;
  kind: PdfKind;
  textPages: number;
  sampledPages: number;
  avgChars: number;
  cjkRatio: number;
  outline: OutlineItem[];
  pageLabels: string[] | null;
  headings: Heading[];
  pageOffset: { offset: number; support: number; sampled: number } | null;
  samples: { page: number; text: string }[];
  ms: number;
}

export async function analyzePdf(file: File, onProgress?: (msg: string, frac: number) => void): Promise<{ doc: PDFDoc; report: PdfReport }> {
  const t0 = performance.now();
  onProgress?.('读取文件…', 0);
  const doc = await openPdf(await file.arrayBuffer());
  const n = doc.numPages;
  const meta = await doc.getMetadata().catch(() => null);
  onProgress?.('读取目录（书签）…', 0.05);
  const outline = await flattenOutline(doc).catch(() => []);
  const pageLabels = await doc.getPageLabels().catch(() => null);

  // 第一轮：均匀抽样 ≤24 页，判断文字版还是扫描版
  const sampleIdx = new Set<number>();
  const k = Math.min(24, n);
  for (let i = 0; i < k; i++) sampleIdx.add(1 + Math.floor((i * (n - 1)) / Math.max(1, k - 1)));
  const stats: PageTextStat[] = [];
  const texts = new Map<number, PageText>();
  let done = 0;
  for (const p of sampleIdx) {
    const pt = await getPageText(doc, p);
    texts.set(p, pt);
    stats.push(statText(p, pt.lines.join('\n')));
    onProgress?.(`抽样第 ${p} 页`, 0.05 + (0.35 * ++done) / sampleIdx.size);
  }
  const cls = classifyPdf(stats);

  // 第二轮：文字版则全书扫描，找章节标题与印刷页码
  if (cls.kind === '文字版' || cls.kind === '混合') {
    for (let p = 1; p <= n; p++) {
      if (!texts.has(p)) texts.set(p, await getPageText(doc, p));
      if (p % 5 === 0) onProgress?.(`扫描全书 ${p}/${n}`, 0.4 + (0.6 * p) / n);
    }
  }
  const ordered = [...texts.values()].sort((a, b) => a.page - b.page);
  const headings = findHeadings(ordered);
  const pageOffset = inferPageOffset(ordered.map((t) => ({ page: t.page, numbers: t.edgeNumbers })));
  const pick = stats
    .filter((s) => s.chars > 0)
    .slice(Math.floor(stats.length / 3), Math.floor(stats.length / 3) + 2);
  onProgress?.('完成', 1);
  return {
    doc,
    report: {
      fileName: file.name,
      fileBytes: file.size,
      numPages: n,
      title: (meta?.info as any)?.Title || undefined,
      kind: cls.kind,
      textPages: cls.textPages,
      sampledPages: stats.length,
      avgChars: cls.avgChars,
      cjkRatio: cls.cjkRatio,
      outline,
      pageLabels: pageLabels ? [...pageLabels] : null,
      headings,
      pageOffset,
      samples: pick.map((s) => ({ page: s.pageIndex, text: s.text.slice(0, 600) })),
      ms: performance.now() - t0,
    },
  };
}

/** 把一页渲染成 JPEG（扫描版 OCR 用） */
export async function renderPageJpeg(doc: PDFDoc, pageNo: number, maxEdge = 2000): Promise<Blob> {
  const page = await doc.getPage(pageNo);
  const vp1 = page.getViewport({ scale: 1 });
  const scale = Math.min(3, maxEdge / Math.max(vp1.width, vp1.height));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport: vp } as any).promise;
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
  canvas.width = canvas.height = 0;
  page.cleanup();
  if (!blob) throw new Error('渲染失败');
  return blob;
}
