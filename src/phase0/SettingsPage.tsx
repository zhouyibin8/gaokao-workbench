import { useEffect, useState } from 'react';
import { SCRIBBLE_KEY, scribbleOn } from '../ui/TextInk';
import { Card, Badge } from '../components';
import { DEFAULT_GAOKAO_AT, extraBodyForPlatform, modelsForPlatform, PLATFORM_PRESETS, ROLES, saveSettings, useSettings, type Platform, type Role, type RoleProvider, type Settings } from '../lib/settings';

export default function SettingsPage() {
  const s = useSettings();
  const [draft, setDraft] = useState<Settings | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [saved, setSaved] = useState(false);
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
      <h1>设置</h1>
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

      <Card title="输入方式">
        <PencilSetting />
      </Card>

      <Card title="高考倒计时">
        <div className="field">
          <label htmlFor="gaokao">高考开考时间（北京时间）</label>
          <input id="gaokao" type="datetime-local" value={draft.gaokaoAt || DEFAULT_GAOKAO_AT} onChange={(e) => e.target.value && set({ gaokaoAt: e.target.value })} style={{ width: 240 }} />
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>默认 2028 年 6 月 7 日 9:00（第一科语文开考）。侧栏顶上的倒计时按这个时间算。</p>
      </Card>

      <Card title="复习">
        {(['解题', '背诵'] as const).map((t) => (
          <div className="field" key={t}>
            <label htmlFor={`iv-${t}`}>
              {t}类复习间隔（天，逗号分隔）
              <span className="muted small"> {t === '解题' ? '数理化、生物计算/实验题：间隔长，要上传重做过程' : '语文、英语、生物概念：和背单词一样'}</span>
            </label>
            <input
              id={`iv-${t}`}
              defaultValue={(draft.trackIntervals?.[t] || []).join(',')}
              onChange={(e) => {
                const xs = e.target.value.split(/[,，\s]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0);
                if (xs.length) set({ trackIntervals: { ...draft.trackIntervals, [t]: xs } });
              }}
            />
          </div>
        ))}
        <p className="small muted">依据见 docs/REVIEW_SCIENCE.md：先做再看答案；对了但不确定不升档；解题类两次做对至少隔 7 天才出变式。</p>
        <div className="row wrap">
          <label htmlFor="cap">每天最多复习</label>
          <input id="cap" type="number" min={1} max={200} value={draft.dailyReviewCap} onChange={(e) => set({ dailyReviewCap: Math.max(1, Number(e.target.value) || 20) })} style={{ width: 100 }} />
          <span>题</span>
          <label htmlFor="lim">每月费用软上限 ¥</label>
          <input id="lim" type="number" min={1} value={draft.monthlySoftLimitCNY} onChange={(e) => set({ monthlySoftLimitCNY: Math.max(1, Number(e.target.value) || 50) })} style={{ width: 100 }} />
        </div>
        <label className="check">
          <input type="checkbox" checked={draft.knowledgeCheck} onChange={(e) => set({ knowledgeCheck: e.target.checked })} />
          看答案前先回忆「核心一句话」
        </label>
        <p className="small muted" style={{ marginBottom: 0 }}>
          语文、英语的错题默认只录入和查看（英语错题里的生词可以点了加进单词本），不进每天的复习。需要的话打开：
        </p>
        <div className="row wrap">
          {(['语文', '英语'] as const).map((k) => (
            <label key={k} className="check">
              <input type="checkbox" checked={!!draft.fullLoop?.[k]} onChange={(e) => set({ fullLoop: { ...{ 语文: false, 英语: false }, ...draft.fullLoop, [k]: e.target.checked } })} />
              {k}错题也走复习闭环
            </label>
          ))}
        </div>
        <div className="row wrap">
          <label htmlFor="vcap">单词每天最多复习</label>
          <input id="vcap" type="number" min={5} max={300} value={draft.dailyVocabCap ?? 30} onChange={(e) => set({ dailyVocabCap: Math.max(5, Number(e.target.value) || 30) })} style={{ width: 100 }} />
          <span>个</span>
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

    </div>
  );
}

function PencilSetting() {
  const [on, setOn] = useState(scribbleOn);
  return (
    <>
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            setOn(e.target.checked);
            localStorage.setItem(SCRIBBLE_KEY, e.target.checked ? '1' : '0');
          }}
        />{' '}
        Apple Pencil 点文字框时直接用 iPad「随手写」写进去
      </label>
      <p className="small muted" style={{ marginBottom: 0 }}>
        默认关：Pencil 点文字框也弹出系统键盘。要手写时点框右上角的 ✍️，写完转成文字。查词、单词本、单词复习的框只走系统键盘，不受这个开关影响（这里要的是打字）。手写板、草稿板默认只认 Pencil，手掌放在屏幕上不会画上去（没有 Pencil 时勾「用手指写」）。
      </p>
    </>
  );
}
