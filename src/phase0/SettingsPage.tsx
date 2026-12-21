import { useEffect, useState } from 'react';
import { Card, Badge } from '../components';
import { db } from '../lib/db';
import { extraBodyForPlatform, modelsForPlatform, PLATFORM_PRESETS, ROLES, saveSettings, useSettings, type Platform, type Role, type RoleProvider, type Settings } from '../lib/settings';

function useUsage() {
  const [u, setU] = useState<{ today: number[]; month: number[] }>({ today: [0, 0, 0], month: [0, 0, 0] });
  useEffect(() => {
    const now = new Date();
    const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const mon0 = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    db.usage
      .where('at')
      .aboveOrEqual(mon0)
      .toArray()
      .then((rows) => {
        const agg = (rs: typeof rows) => [rs.length, rs.reduce((a, r) => a + r.inTokens, 0), rs.reduce((a, r) => a + r.outTokens, 0)];
        setU({ today: agg(rows.filter((r) => r.at >= day0)), month: agg(rows) });
      });
  }, []);
  return u;
}

export default function SettingsPage() {
  const s = useSettings();
  const [draft, setDraft] = useState<Settings | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [saved, setSaved] = useState(false);
  const usage = useUsage();
  useEffect(() => {
    if (s && !draft) setDraft(s);
  }, [s, draft]);
  if (!draft) return <p>加载中…</p>;

  const set = (patch: Partial<Settings>) => {
    setDraft({ ...draft, ...patch });
    setSaved(false);
  };
  const preset = PLATFORM_PRESETS[draft.platform];
  const rp = (r: Role): RoleProvider => draft.roleProviders[r] || { enabled: false, platform: 'bailian', baseURL: PLATFORM_PRESETS.bailian.baseURL, apiKey: '' };
  const setRp = (r: Role, patch: Partial<RoleProvider>) => {
    const next = { ...rp(r), ...patch };
    const extraBody = patch.platform ? { ...draft.extraBody, [r]: extraBodyForPlatform(draft.extraBody, patch.platform)[r] } : draft.extraBody;
    set({ roleProviders: { ...draft.roleProviders, [r]: next }, extraBody });
  };

  return (
    <div className="page">
      <h1>设置（API）</h1>
      <p className="muted">
        API Key 只保存在这台设备的浏览器数据库里，不会写进代码，也不会上传到部署服务器。别人拿到网址也用不了你的 Key。
      </p>

      <Card title="模型平台">
        <div className="field">
          <label>平台</label>
          <div className="seg">
            {(Object.keys(PLATFORM_PRESETS) as Settings['platform'][]).map((p) => (
              <button
                key={p}
                className={draft.platform === p ? 'on' : ''}
                onClick={() => set({ platform: p, baseURL: PLATFORM_PRESETS[p].baseURL || draft.baseURL, extraBody: extraBodyForPlatform(draft.extraBody, p), models: modelsForPlatform(draft.models, p) })}
              >
                {PLATFORM_PRESETS[p].label}
              </button>
            ))}
          </div>
          {preset.note && <small className="muted">{preset.note}</small>}
        </div>
        <div className="field">
          <label htmlFor="baseurl">baseURL</label>
          <input id="baseurl" value={draft.baseURL} onChange={(e) => set({ baseURL: e.target.value.trim() })} placeholder="https://…/v1" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </div>
        <div className="field">
          <label htmlFor="apikey">API Key</label>
          <div className="row">
            <input
              id="apikey"
              type={showKey ? 'text' : 'password'}
              value={draft.apiKey}
              onChange={(e) => set({ apiKey: e.target.value.trim() })}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              style={{ flex: 1 }}
            />
            <button className="ghost" onClick={() => setShowKey(!showKey)}>
              {showKey ? '隐藏' : '显示'}
            </button>
          </div>
        </div>
        <div className="field">
          <label>调用方式（transport）</label>
          <div className="seg">
            <button className={draft.transport === 'relay' ? 'on' : ''} onClick={() => set({ transport: 'relay' })}>
              中转函数 /api/llm
            </button>
            <button className={draft.transport === 'direct' ? 'on' : ''} onClick={() => set({ transport: 'direct' })}>
              浏览器直连
            </button>
          </div>
          <small className="muted">DeepSeek 可以直连，部署在 GitHub Pages 这类纯静态网站也能用。只有当某个角色改用不允许跨域的平台（如百炼）时，才需要部署中转函数并切到「中转」。「③ 连通性」页会两种都测。</small>
        </div>
        <div className="field">
          <label htmlFor="relay">中转地址</label>
          <input id="relay" value={draft.relayURL} onChange={(e) => set({ relayURL: e.target.value.trim() })} autoCapitalize="off" spellCheck={false} />
        </div>
      </Card>

      <Card title="各角色的模型">
        {ROLES.map((r) => (
          <div className="field" key={r.id}>
            <label htmlFor={`m-${r.id}`}>
              {r.label} <small className="muted">{r.hint}</small>
            </label>
            <input
              id={`m-${r.id}`}
              value={draft.models[r.id]}
              onChange={(e) => set({ models: { ...draft.models, [r.id]: e.target.value.trim() } })}
              placeholder="模型名"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <details open={rp(r.id).enabled}>
              <summary>{rp(r.id).enabled ? `改用其他平台：${PLATFORM_PRESETS[rp(r.id).platform].label}` : '改用其他平台（可选）'}</summary>
              <label className="check">
                <input type="checkbox" checked={rp(r.id).enabled} onChange={(e) => setRp(r.id, { enabled: e.target.checked })} /> 这个角色不用主平台
              </label>
              {rp(r.id).enabled && (
                <>
                  <div className="seg wrap">
                    {(Object.keys(PLATFORM_PRESETS) as Platform[]).map((p) => (
                      <button key={p} className={rp(r.id).platform === p ? 'on' : ''} onClick={() => setRp(r.id, { platform: p, baseURL: PLATFORM_PRESETS[p].baseURL || rp(r.id).baseURL })}>
                        {PLATFORM_PRESETS[p].label}
                      </button>
                    ))}
                  </div>
                  <input aria-label={`${r.id} baseURL`} value={rp(r.id).baseURL} onChange={(e) => setRp(r.id, { baseURL: e.target.value.trim() })} placeholder="baseURL" autoCapitalize="off" spellCheck={false} />
                  <input aria-label={`${r.id} API Key`} type="password" value={rp(r.id).apiKey} onChange={(e) => setRp(r.id, { apiKey: e.target.value.trim() })} placeholder="这个平台的 API Key" autoComplete="off" autoCapitalize="off" spellCheck={false} />
                </>
              )}
            </details>
            <details open={!!draft.extraBody[r.id]}>
              <summary>附加参数{draft.extraBody[r.id] ? '（已关闭深度思考，省 token）' : '（高级）'}</summary>
              <textarea
                rows={2}
                value={draft.extraBody[r.id]}
                onChange={(e) => set({ extraBody: { ...draft.extraBody, [r.id]: e.target.value } })}
                placeholder={'合并进请求体的 JSON，例如关闭深度思考：\n火山方舟 {"thinking":{"type":"disabled"}}　百炼 {"enable_thinking":false}'}
                spellCheck={false}
              />
            </details>
          </div>
        ))}
        <small className="muted">识别、写作、快速三个角色默认关闭深度思考，推理角色用低强度思考：大部分任务用不着深度思考，能省下大量 token。如果「③ 连通性」报参数错误，清空对应的附加参数即可。</small>
        <div className="field">
          <label htmlFor="timeout">超时（秒）</label>
          <input id="timeout" type="number" min={10} max={600} value={draft.timeoutMs / 1000} onChange={(e) => set({ timeoutMs: Math.max(10, Number(e.target.value) || 60) * 1000 })} style={{ width: 120 }} />
        </div>
      </Card>

      <div className="row sticky-actions">
        <button
          className="primary"
          onClick={async () => {
            await saveSettings(draft);
            setSaved(true);
          }}
        >
          保存设置
        </button>
        {saved && <Badge tone="ok">已保存</Badge>}
      </div>

      <Card title="用量（本机记录）">
        <table className="tbl">
          <thead>
            <tr>
              <th></th>
              <th>调用次数</th>
              <th>输入 token</th>
              <th>输出 token</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>今日</td>
              {usage.today.map((n, i) => (
                <td key={i}>{n.toLocaleString()}</td>
              ))}
            </tr>
            <tr>
              <td>本月</td>
              {usage.month.map((n, i) => (
                <td key={i}>{n.toLocaleString()}</td>
              ))}
            </tr>
          </tbody>
        </table>
        <small className="muted">费用估算和月度软上限在 Phase 1 加入（需要先确定平台和单价）。硬上限请在平台控制台设置。</small>
      </Card>
    </div>
  );
}
