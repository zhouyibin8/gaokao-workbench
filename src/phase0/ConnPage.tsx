import { useState } from 'react';
import { Badge, Card, ms } from '../components';
import { db } from '../lib/db';
import { chat, explainError, LlmError, probeRelay, type ChatMessage } from '../lib/llm';
import { formatBytes } from '../lib/image';
import { extractJSON } from '../lib/jsonExtract';
import { providerFor, ROLES, useSettings, type Role, type Settings } from '../lib/settings';
import * as P from '../prompts/ping';

type Transport = Settings['transport'];
type TestId = 'stream' | 'nostream' | 'image' | 'long';
const TESTS: { id: TestId; label: string; role?: Role }[] = [
  { id: 'stream', label: '文字 · 流式' },
  { id: 'nostream', label: '文字 · 非流式' },
  { id: 'image', label: '图片识别（vision 模型）', role: 'vision' },
  { id: 'long', label: '长输出 · 流式（约 600 字）' },
];

interface Row {
  transport: Transport;
  test: TestId;
  model: string;
  ok: boolean;
  ms?: number;
  firstTokenMs?: number | null;
  tokens?: string;
  note: string;
}

function redSquare(): string {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d62828';
  g.fillRect(0, 0, 256, 256);
  return c.toDataURL('image/jpeg', 0.9);
}

async function runOne(transport: Transport, test: TestId, role: Role, model: string): Promise<Row> {
  const base = { transport, test, model };
  let messages: ChatMessage[];
  if (test === 'image') {
    messages = [
      { role: 'system', content: P.SYSTEM },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: redSquare() } }, { type: 'text', text: P.USER_IMAGE }] },
    ];
  } else if (test === 'long') {
    messages = [{ role: 'user', content: P.USER_LONG }];
  } else {
    messages = [
      { role: 'system', content: P.SYSTEM },
      { role: 'user', content: P.USER },
    ];
  }
  try {
    const r = await chat({ role, model, transport, messages, purpose: `phase0-conn-${test}`, stream: test !== 'nostream', timeoutMs: test === 'long' ? 180000 : undefined });
    let note = '';
    if (test === 'long') note = `${Array.from(r.text).length} 字，${(Array.from(r.text).length / (r.ms / 1000)).toFixed(0)} 字/秒`;
    else {
      const j = extractJSON<any>(r.text);
      note = j.ok ? `JSON 正常：${JSON.stringify(j.value)}` : `非 JSON：${r.text.slice(0, 60)}`;
    }
    if (r.reasoning) note += `（含思考内容 ${Array.from(r.reasoning).length} 字）`;
    return { ...base, ok: true, ms: r.ms, firstTokenMs: r.firstTokenMs, tokens: `${r.inTokens}${r.cacheHitTokens ? `（缓存${r.cacheHitTokens}）` : ''}/${r.outTokens}`, note };
  } catch (e) {
    return { ...base, ok: false, note: explainError(e) + (e instanceof LlmError ? ` [${e.kind}]` : '') };
  }
}

const PROBE_SIZES = [256 * 1024, 1024 * 1024, 4 * 1024 * 1024, 8 * 1024 * 1024, 16 * 1024 * 1024];

export default function ConnPage() {
  const s = useSettings();
  const [rows, setRows] = useState<Row[]>([]);
  const [probes, setProbes] = useState<{ size: number; ok: boolean; status: number; ms: number; error?: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [testRole, setTestRole] = useState<Role>('fast');
  const [withLong, setWithLong] = useState(true);
  if (!s) return null;

  const runAll = async () => {
    setBusy(true);
    setRows([]);
    const out: Row[] = [];
    for (const transport of ['direct', 'relay'] as Transport[]) {
      for (const t of TESTS) {
        if (t.id === 'long' && !withLong) continue;
        const role = t.role || testRole;
        const model = s.models[role];
        const r = model ? await runOne(transport, t.id, role, model) : { transport, test: t.id, model: '—', ok: false, note: `未设置 ${role} 模型` };
        out.push(r);
        setRows([...out]);
      }
    }
    await db.p0.add({ at: Date.now(), kind: 'conn', data: { platform: s.platform, baseURL: s.baseURL, rows: out } });
    setBusy(false);
  };

  const runProbe = async () => {
    setBusy(true);
    setProbes([]);
    const out: typeof probes = [];
    for (const size of PROBE_SIZES) {
      const r = await probeRelay(size);
      out.push({ size, ...r });
      setProbes([...out]);
      if (!r.ok) break;
    }
    await db.p0.add({ at: Date.now(), kind: 'conn', data: { probes: out } });
    setBusy(false);
  };

  const summary = (t: Transport) => {
    const rs = rows.filter((r) => r.transport === t);
    if (!rs.length) return null;
    const ok = rs.filter((r) => r.ok).length;
    return <Badge tone={ok === rs.length ? 'ok' : ok === 0 ? 'bad' : 'warn'}>{t === 'direct' ? '直连' : '中转'} {ok}/{rs.length} 通过</Badge>;
  };

  return (
    <div className="page">
      <h1>连通性：浏览器直连 vs 中转函数</h1>
      <p className="muted">
        用来决定 <code>transport</code> 的默认值。请在<b>部署后的网址</b>、<b>学生的 iPad</b> 上再跑一次——跨域限制只有在真实环境里才能测准。
        直连失败、中转成功，通常说明平台不允许浏览器跨域调用。
      </p>

      <Card
        title="模型调用测试"
        actions={
          <button className="primary" disabled={busy} onClick={runAll}>
            {busy ? '测试中…' : '开始测试'}
          </button>
        }
      >
        <div className="row wrap">
          <label>文字测试用的角色：</label>
          <div className="seg">
            {ROLES.map((r) => (
              <button key={r.id} className={testRole === r.id ? 'on' : ''} onClick={() => setTestRole(r.id)}>
                {r.id}
              </button>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={withLong} onChange={(e) => setWithLong(e.target.checked)} /> 包含长输出测试（检查中转对长时间流式响应的支持）
          </label>
        </div>
        <p className="muted small">
          文字测试：{providerFor(s, testRole).baseURL || '未设置'} · {s.models[testRole] || '未设置模型'}；图片测试：{providerFor(s, 'vision').baseURL || '未设置'} · {s.models.vision || '未设置模型'}
        </p>
        <div className="row">{summary('direct')} {summary('relay')}</div>
        {rows.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>方式</th>
                  <th>测试</th>
                  <th>结果</th>
                  <th>首字</th>
                  <th>总耗时</th>
                  <th>token 入/出</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.transport === 'direct' ? '直连' : '中转'}</td>
                    <td>{TESTS.find((t) => t.id === r.test)?.label}</td>
                    <td>{r.ok ? <Badge tone="ok">通过</Badge> : <Badge tone="bad">失败</Badge>}</td>
                    <td>{ms(r.firstTokenMs)}</td>
                    <td>{ms(r.ms)}</td>
                    <td>{r.tokens || '—'}</td>
                    <td className="note">{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="中转请求体大小上限"
        actions={
          <button disabled={busy} onClick={runProbe}>
            探测
          </button>
        }
      >
        <p className="muted">
          拍照题目和作文会以图片形式发给模型，一次可能有几 MB。这里只把空数据发给中转函数，看部署平台最多能收多大，<b>不调用模型、不花钱</b>。
        </p>
        {probes.length > 0 && (
          <table className="tbl">
            <thead>
              <tr>
                <th>大小</th>
                <th>结果</th>
                <th>耗时</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              {probes.map((p) => (
                <tr key={p.size}>
                  <td>{formatBytes(p.size)}</td>
                  <td>{p.ok ? <Badge tone="ok">收到</Badge> : <Badge tone="bad">失败 {p.status || ''}</Badge>}</td>
                  <td>{ms(p.ms)}</td>
                  <td className="note">{p.error || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
