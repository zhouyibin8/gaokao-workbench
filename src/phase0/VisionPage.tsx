import { useEffect, useMemo, useState } from 'react';
import { Badge, Card, DiffView, ms } from '../components';
import { Md } from '../ui/Md';
import { cer, countUnclear } from '../lib/cer';
import { db } from '../lib/db';
import { blobToDataURL, compressImage, formatBytes } from '../lib/image';
import { extractJSON } from '../lib/jsonExtract';
import { chat, explainError, type ContentPart } from '../lib/llm';
import { useSettings } from '../lib/settings';
import * as Stem from '../prompts/vision-stem';
import * as Hand from '../prompts/vision-handwriting';
import * as Essay from '../prompts/vision-essay';

type SampleType = 'stem' | 'hand' | 'essay-zh' | 'essay-en';
const TYPES: { id: SampleType; label: string; refHint: string }[] = [
  { id: 'stem', label: '带手写批改的印刷数学题', refHint: '照题目印刷体逐字录入（公式可写 LaTeX 或直接写，例如 x^2-3x+2<0）。不录手写部分。' },
  { id: 'hand', label: '手写物理解答', refHint: '照学生手写逐字录入，算错的地方也照抄。' },
  { id: 'essay-zh', label: '手写语文作文', refHint: '照原稿逐字录入，错别字照抄（建议挑一篇有错别字的，或者让学生故意写错几个字）。' },
  { id: 'essay-en', label: '手写英语作文', refHint: '照原稿逐词录入，拼写和语法错误照抄。' },
];

function promptFor(t: SampleType): { system: string; user: string; version: string } {
  if (t === 'stem') return { system: Stem.SYSTEM, user: Stem.USER, version: `vision-stem v${Stem.VERSION}` };
  if (t === 'hand') return { system: Hand.SYSTEM, user: Hand.USER, version: `vision-handwriting v${Hand.VERSION}` };
  return { system: t === 'essay-zh' ? Essay.SYSTEM_ZH : Essay.SYSTEM_EN, user: Essay.USER, version: `vision-essay v${Essay.VERSION}` };
}

/** 从模型 JSON 里取出用于对比的纯文本 */
function textOf(t: SampleType, raw: string): { text: string; json: boolean; display: string } {
  const j = extractJSON<any>(raw);
  if (!j.ok) return { text: raw, json: false, display: raw };
  const v = j.value || {};
  if (t === 'stem') {
    const opts: string[] = Array.isArray(v.options) ? v.options : [];
    const text = [v.stem_markdown || '', ...opts].join('\n');
    const display = (v.stem_markdown || '') + (opts.length ? '\n\n' + opts.map((o, i) => `${'ABCDEFG'[i]}. ${o}`).join('\n\n') : '');
    return { text, json: true, display };
  }
  if (t === 'hand') return { text: v.text || '', json: true, display: (v.text || '').replace(/\n/g, '  \n') };
  const text = [v.title, v.text].filter(Boolean).join('\n');
  return { text, json: true, display: (v.title ? `**${v.title}**\n\n` : '') + (v.text || '') };
}

interface Result {
  dbId?: number;
  model: string;
  status: 'running' | 'done' | 'error';
  raw: string;
  error?: string;
  ms?: number;
  firstTokenMs?: number | null;
  inTokens?: number;
  outTokens?: number;
  requestBytes?: number;
  rating?: number;
  notes?: string;
}

export default function VisionPage() {
  const s = useSettings();
  const [type, setType] = useState<SampleType>('stem');
  const [label, setLabel] = useState('');
  const [files, setFiles] = useState<Blob[]>([]);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [ref, setRef] = useState('');
  const [models, setModels] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    if (s && !models) setModels(s.models.vision);
  }, [s]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const urls = files.map((f) => URL.createObjectURL(f));
    setThumbs(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);

  const typeInfo = TYPES.find((t) => t.id === type)!;
  const totalBytes = useMemo(() => files.reduce((a, f) => a + f.size, 0), [files]);

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setPreparing(true);
    const out: Blob[] = [];
    for (const f of Array.from(list)) out.push(await compressImage(f));
    setFiles((prev) => [...prev, ...out]);
    setPreparing(false);
  };

  const run = async () => {
    const ms_ = models
      .split(/[,，\s]+/)
      .map((m) => m.trim())
      .filter(Boolean);
    if (!files.length || !ms_.length) return;
    setBusy(true);
    const p = promptFor(type);
    const parts: ContentPart[] = [];
    for (const f of files) parts.push({ type: 'image_url', image_url: { url: await blobToDataURL(f) } });
    parts.push({ type: 'text', text: p.user });
    const out: Result[] = ms_.map((m) => ({ model: m, status: 'running', raw: '' }));
    setResults([...out]);
    for (let i = 0; i < ms_.length; i++) {
      const update = (patch: Partial<Result>) => {
        out[i] = { ...out[i], ...patch };
        setResults([...out]);
      };
      try {
        const r = await chat({
          role: 'vision',
          model: ms_[i],
          purpose: `phase0-vision-${type}`,
          messages: [
            { role: 'system', content: p.system },
            { role: 'user', content: parts },
          ],
          temperature: 0,
          timeoutMs: 180000,
          onDelta: (t) => update({ raw: t }),
        });
        update({ status: 'done', raw: r.text, ms: r.ms, firstTokenMs: r.firstTokenMs, inTokens: r.inTokens, outTokens: r.outTokens, requestBytes: r.requestBytes });
      } catch (e) {
        update({ status: 'error', error: explainError(e) });
      }
      const res = out[i];
      const t = textOf(type, res.raw);
      const c = ref.trim() ? cer(ref, t.text) : null;
      const id = await db.p0.add({
        at: Date.now(),
        kind: 'vision',
        data: {
          sampleType: type,
          sampleLabel: label || typeInfo.label,
          images: files.length,
          imageBytes: totalBytes,
          prompt: p.version,
          transport: s?.transport,
          model: res.model,
          ok: res.status === 'done',
          error: res.error,
          json: t.json,
          cer: c?.cer ?? null,
          distance: c?.distance ?? null,
          refLen: c?.refLen ?? null,
          unclear: countUnclear(t.text),
          ms: res.ms,
          firstTokenMs: res.firstTokenMs,
          inTokens: res.inTokens,
          outTokens: res.outTokens,
          output: res.raw.slice(0, 4000),
        },
      });
      update({ dbId: id });
    }
    setBusy(false);
  };

  const rate = async (i: number, patch: { rating?: number; notes?: string }) => {
    const r = { ...results[i], ...patch };
    setResults(results.map((x, j) => (j === i ? r : x)));
    if (r.dbId) {
      const row = await db.p0.get(r.dbId);
      if (row) await db.p0.update(r.dbId, { data: { ...row.data, rating: r.rating, notes: r.notes } });
    }
  };

  return (
    <div className="page">
      <h1>识别效果测试</h1>
      <p className="muted">
        SPEC 要求每类测 3 个样本。每次测 1 个样本，可以同时填几个 vision 模型做对比（用逗号分隔）。
        如果填了「参考文本」，会自动算出<b>字符错误率</b>并标出差异——尤其要看模型有没有<b>偷偷改掉学生的错别字</b>（这一条不合格的模型不能用）。
      </p>

      <Card title="1. 样本">
        <div className="seg wrap">
          {TYPES.map((t) => (
            <button key={t.id} className={type === t.id ? 'on' : ''} onClick={() => setType(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor="lbl">样本名称（报告里用）</label>
          <input id="lbl" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={`例如：${typeInfo.label} 样本1`} />
        </div>
        <div className="field">
          <label>照片（可多张，按顺序）</label>
          <div className="row wrap">
            <label className="btn">
              拍照 / 选图
              <input type="file" accept="image/*" multiple hidden onChange={(e) => (pick(e.target.files), (e.target.value = ''))} />
            </label>
            {files.length > 0 && (
              <button className="ghost" onClick={() => setFiles([])}>
                清空
              </button>
            )}
            {preparing && <span className="muted">压缩中…</span>}
            {files.length > 0 && <span className="muted">{files.length} 张，压缩后共 {formatBytes(totalBytes)}</span>}
          </div>
          <div className="thumbs">
            {thumbs.map((u, i) => (
              <img key={u} src={u} alt={`第${i + 1}张`} />
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="ref">参考文本（可选，推荐）</label>
          <textarea id="ref" rows={6} value={ref} onChange={(e) => setRef(e.target.value)} placeholder={typeInfo.refHint} />
        </div>
      </Card>

      <Card
        title="2. 模型"
        actions={
          <button className="primary" disabled={busy || !files.length || !models.trim()} onClick={run}>
            {busy ? '识别中…' : '开始识别'}
          </button>
        }
      >
        <div className="field">
          <label htmlFor="models">vision 模型（多个用逗号分隔）</label>
          <input id="models" value={models} onChange={(e) => setModels(e.target.value)} autoCapitalize="off" spellCheck={false} />
        </div>
        <small className="muted">使用的 prompt：{promptFor(type).version}（文件在 src/prompts/）。调用方式：{s?.transport === 'direct' ? '直连' : '中转'}。</small>
      </Card>

      {results.map((r, i) => {
        const t = textOf(type, r.raw);
        const c = ref.trim() && r.status === 'done' ? cer(ref, t.text) : null;
        const unclear = countUnclear(t.text);
        return (
          <Card
            key={i}
            title={
              <>
                {r.model}{' '}
                {r.status === 'running' ? <Badge tone="info">识别中</Badge> : r.status === 'error' ? <Badge tone="bad">失败</Badge> : <Badge tone="ok">完成</Badge>}
              </>
            }
          >
            {r.error && <p className="err">{r.error}</p>}
            <div className="row wrap small">
              {c && (
                <Badge tone={c.cer < 0.02 ? 'ok' : c.cer < 0.08 ? 'warn' : 'bad'}>
                  字符错误率 {(c.cer * 100).toFixed(1)}%（{c.distance}/{c.refLen}）
                </Badge>
              )}
              {r.status === 'done' && <Badge tone={t.json ? 'ok' : 'warn'}>{t.json ? 'JSON 正常' : '非 JSON'}</Badge>}
              {r.status === 'done' && <Badge>【?】×{unclear}</Badge>}
              {r.ms !== undefined && <span className="muted">首字 {ms(r.firstTokenMs)} · 总 {ms(r.ms)} · token {r.inTokens}/{r.outTokens} · 请求 {formatBytes(r.requestBytes || 0)}</span>}
            </div>
            <div className="split">
              <div>
                <h3>渲染结果</h3>
                <Md>{t.display || '…'}</Md>
              </div>
              {c ? (
                <div>
                  <h3>
                    与参考文本的差异 <small className="muted">红删除线 = 原稿有、转写漏了或改了；绿 = 转写多出或改成的字</small>
                  </h3>
                  <DiffView ops={c.ops} />
                </div>
              ) : (
                <div>
                  <h3>原始输出</h3>
                  <pre className="raw">{r.raw}</pre>
                </div>
              )}
            </div>
            {r.status !== 'running' && (
              <div className="row wrap">
                <span>人工评分：</span>
                <div className="seg">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} className={r.rating === n ? 'on' : ''} onClick={() => rate(i, { rating: n })}>
                      {n}
                    </button>
                  ))}
                </div>
                <input style={{ flex: 1, minWidth: 200 }} placeholder="备注：例如「把错别字改对了」「漏了图形占位」" value={r.notes || ''} onChange={(e) => rate(i, { notes: e.target.value })} />
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
