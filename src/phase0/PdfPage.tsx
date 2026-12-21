import { useRef, useState } from 'react';
import { Badge, Card, ms } from '../components';
import { Md } from '../ui/Md';
import { db } from '../lib/db';
import { blobToDataURL, formatBytes } from '../lib/image';
import { extractJSON } from '../lib/jsonExtract';
import { chat, explainError } from '../lib/llm';
import { analyzePdf, renderPageJpeg, type PdfReport } from '../lib/pdf';
import * as Ocr from '../prompts/vision-page-ocr';

type Doc = Awaited<ReturnType<typeof analyzePdf>>['doc'];

export default function PdfPage() {
  const [report, setReport] = useState<PdfReport | null>(null);
  const [progress, setProgress] = useState<{ msg: string; frac: number } | null>(null);
  const [err, setErr] = useState('');
  const docRef = useRef<Doc | null>(null);
  const [ocrPage, setOcrPage] = useState(20);
  const [ocr, setOcr] = useState<{ busy: boolean; text?: string; printed?: number | null; inTokens?: number; outTokens?: number; ms?: number; error?: string; imgBytes?: number } | null>(null);

  const open = async (f: File | undefined) => {
    if (!f) return;
    setErr('');
    setReport(null);
    setOcr(null);
    try {
      const { doc, report } = await analyzePdf(f, (msg, frac) => setProgress({ msg, frac }));
      docRef.current = doc;
      setReport(report);
      setOcrPage(Math.min(report.numPages, Math.max(1, Math.round(report.numPages / 4))));
      await db.p0.add({
        at: Date.now(),
        kind: 'pdf',
        data: { ...report, samples: report.samples.map((s) => ({ page: s.page, text: s.text.slice(0, 200) })), outline: report.outline.slice(0, 80) },
      });
    } catch (e) {
      setErr(String((e as Error)?.message || e));
    } finally {
      setProgress(null);
    }
  };

  const runOcr = async () => {
    if (!docRef.current || !report) return;
    setOcr({ busy: true });
    try {
      const img = await renderPageJpeg(docRef.current, ocrPage);
      const r = await chat({
        role: 'vision',
        purpose: 'phase0-pdf-ocr',
        messages: [
          { role: 'system', content: Ocr.SYSTEM },
          { role: 'user', content: [{ type: 'image_url', image_url: { url: await blobToDataURL(img) } }, { type: 'text', text: Ocr.USER }] },
        ],
        temperature: 0,
        timeoutMs: 180000,
        onDelta: (t) => setOcr({ busy: true, text: t }),
      });
      const j = extractJSON<any>(r.text);
      const res = { busy: false, text: j.ok ? j.value.markdown : r.text, printed: j.ok ? j.value.printed_page : null, inTokens: r.inTokens, outTokens: r.outTokens, ms: r.ms, imgBytes: img.size };
      setOcr(res);
      await db.p0.add({ at: Date.now(), kind: 'pdf', data: { ocrSample: { file: report.fileName, page: ocrPage, numPages: report.numPages, inTokens: r.inTokens, outTokens: r.outTokens, ms: r.ms, json: j.ok, printed: res.printed } } });
    } catch (e) {
      setOcr({ busy: false, error: explainError(e) });
    }
  };

  const chapters = report?.headings.filter((h) => h.level === 'chapter').length ?? 0;
  const sections = report?.headings.filter((h) => h.level === 'section').length ?? 0;

  return (
    <div className="page">
      <h1>课本 PDF 体检</h1>
      <p className="muted">
        用生物必修1 测试：判断是文字版还是扫描版，目录能不能提取出来，印刷页码能不能对上。<b>PDF 只在这台设备上解析，不会上传。</b>
      </p>
      <Card>
        <label className="btn primary">
          选择 PDF
          <input type="file" accept="application/pdf" hidden onChange={(e) => (open(e.target.files?.[0]), (e.target.value = ''))} />
        </label>
        {progress && (
          <div className="progress">
            <div style={{ width: `${Math.round(progress.frac * 100)}%` }} />
            <span>{progress.msg}</span>
          </div>
        )}
        {err && <p className="err">解析失败：{err}</p>}
      </Card>

      {report && (
        <>
          <Card title={`结论：${report.kind}`}>
            <table className="tbl">
              <tbody>
                <tr><td>文件</td><td>{report.fileName}（{formatBytes(report.fileBytes)}，{report.numPages} 页）</td></tr>
                <tr><td>类型</td><td><Badge tone={report.kind === '文字版' ? 'ok' : report.kind === '扫描版' ? 'warn' : 'bad'}>{report.kind}</Badge> 抽样 {report.sampledPages} 页，其中有文字层 {report.textPages} 页；平均每页 {Math.round(report.avgChars)} 字；汉字占比 {(report.cjkRatio * 100).toFixed(0)}%</td></tr>
                <tr><td>PDF 书签目录</td><td>{report.outline.length ? <Badge tone="ok">{report.outline.length} 项</Badge> : <Badge tone="warn">没有</Badge>}</td></tr>
                <tr><td>标题识别（第X章/第X节）</td><td>{chapters} 章，{sections} 节{report.kind === '扫描版' ? '（扫描版需 OCR 后才能识别）' : ''}</td></tr>
                <tr><td>印刷页码</td><td>{report.pageOffset ? `印刷页码 ≈ PDF 页码 − ${report.pageOffset.offset}（${(report.pageOffset.support * 100).toFixed(0)}% 的页一致，样本 ${report.pageOffset.sampled} 页）` : '没有识别出来'}{report.pageLabels ? `；PDF 自带页码标签（如 ${report.pageLabels.slice(10, 13).join('、')}）` : ''}</td></tr>
                <tr><td>耗时</td><td>{ms(report.ms)}</td></tr>
              </tbody>
            </table>
            {report.kind === '文字层疑似乱码' && <p className="err">有文字层但汉字很少，可能是字体编码问题，提取出来的是乱码。这种情况要按扫描版走 OCR。请看下面「文字样本」确认。</p>}
          </Card>

          <div className="split">
            <Card title="PDF 书签目录">
              {report.outline.length ? (
                <ul className="outline">
                  {report.outline.map((o, i) => (
                    <li key={i} style={{ paddingLeft: o.depth * 16 }}>
                      {o.title} <span className="muted">p.{o.page ?? '?'}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">没有书签，导入时用标题正则或 OCR 识别。</p>
              )}
            </Card>
            <Card title="正则识别的章节标题">
              {report.headings.length ? (
                <ul className="outline">
                  {report.headings.map((h, i) => (
                    <li key={i} style={{ paddingLeft: h.level === 'section' ? 16 : 0 }}>
                      第{h.num}{h.level === 'chapter' ? '章' : '节'} {h.title} <span className="muted">PDF p.{h.page}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">没有识别到。</p>
              )}
            </Card>
          </div>

          <Card title="文字样本（检查有没有乱码、顺序对不对）">
            {report.samples.length ? (
              report.samples.map((s) => (
                <div key={s.page}>
                  <h3>PDF 第 {s.page} 页</h3>
                  <pre className="raw">{s.text}</pre>
                </div>
              ))
            ) : (
              <p className="muted">抽样页都没有文字层。</p>
            )}
          </Card>

          <Card
            title="单页 OCR 试验（估算扫描版的调用量）"
            actions={
              <>
                <input type="number" min={1} max={report.numPages} value={ocrPage} onChange={(e) => setOcrPage(Math.max(1, Math.min(report.numPages, Number(e.target.value) || 1)))} style={{ width: 90 }} />
                <button disabled={ocr?.busy} onClick={runOcr}>
                  {ocr?.busy ? '识别中…' : '识别这一页'}
                </button>
              </>
            }
          >
            <p className="muted">用 vision 模型识别 1 页，看效果并估算 5 册全部 OCR 的 token 量。文字版课本也可以跑一页，对比提取质量。</p>
            {ocr?.error && <p className="err">{ocr.error}</p>}
            {ocr?.inTokens !== undefined && (
              <p>
                本页：图片 {formatBytes(ocr.imgBytes || 0)}，token {ocr.inTokens}/{ocr.outTokens}，耗时 {ms(ocr.ms)}，识别出印刷页码：{ocr.printed ?? '无'}。
                <br />
                按此估算本册 {report.numPages} 页：约 <b>{(((ocr.inTokens || 0) + (ocr.outTokens || 0)) * report.numPages / 10000).toFixed(1)} 万 token</b>，约 {Math.round(((ocr.ms || 0) * report.numPages) / 60000)} 分钟（逐页串行）。
              </p>
            )}
            {ocr?.text && <Md>{ocr.text}</Md>}
          </Card>
        </>
      )}
    </div>
  );
}
