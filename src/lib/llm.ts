import { db } from './db';
import { loadSettings, providerFor, type Role, type Settings } from './settings';
import { SSEParser } from './sse';

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' | 'original' } };
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
}

export interface ChatOptions {
  role: Role;
  purpose: string;
  messages: ChatMessage[];
  /** 覆盖设置里的模型名（Phase 0 对比多个模型时用） */
  model?: string;
  /** 覆盖设置里的通道 */
  transport?: Settings['transport'];
  stream?: boolean;
  temperature?: number;
  maxTokens?: number;
  onDelta?: (textSoFar: string, reasoningSoFar: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** 合并在设置里的附加参数之后（例如生物联网搜索时关闭思考） */
  extra?: Record<string, unknown>;
  /** DeepSeek 联网搜索：模型自己决定搜不搜，搜索在服务端完成 */
  webSearch?: boolean;
}

export interface WebSourceRef {
  url: string;
  title: string;
}

export interface ChatResult {
  text: string;
  reasoning: string;
  model: string;
  transport: Settings['transport'];
  inTokens: number;
  outTokens: number;
  /** 输入中命中平台缓存的 token 数（DeepSeek / 百炼等会返回），命中部分更便宜 */
  cacheHitTokens: number;
  ms: number;
  firstTokenMs: number | null;
  requestBytes: number;
  /** 联网搜索时：回答引用的网页（annotations）和搜到的网页（server_tool_calls） */
  citations: WebSourceRef[];
  searched: WebSourceRef[];
}

/** 从 DeepSeek 联网工具的返回里取出网页来源（字段见 api-docs.deepseek.com/guides/web_tools） */
export function collectSources(msg: any): { citations: WebSourceRef[]; searched: WebSourceRef[] } {
  const seen = new Set<string>();
  const citations: WebSourceRef[] = [];
  for (const a of msg?.annotations || []) {
    const c = a?.url_citation;
    if (c?.url && !seen.has(c.url)) {
      seen.add(c.url);
      citations.push({ url: c.url, title: c.title && c.title !== c.url ? c.title : '' });
    }
  }
  const seen2 = new Set<string>();
  const searched: WebSourceRef[] = [];
  for (const step of msg?.server_tool_calls || []) {
    for (const call of step?.calls || []) {
      const list = [...(call?.sources || []), ...(call?.page ? [call.page] : [])];
      for (const src of list) {
        if (src?.url && !seen2.has(src.url)) {
          seen2.add(src.url);
          searched.push({ url: src.url, title: src.title || src.site_name || '' });
        }
      }
    }
  }
  for (const c of citations) if (!c.title) c.title = searched.find((x) => x.url === c.url)?.title || c.url;
  return { citations, searched };
}

export type LlmErrorKind = 'config' | 'network' | 'http' | 'timeout' | 'abort' | 'parse';
export class LlmError extends Error {
  constructor(
    public kind: LlmErrorKind,
    message: string,
    public status?: number,
    public detail?: string,
  ) {
    super(message);
  }
}

export function explainError(e: unknown): string {
  if (e instanceof LlmError) {
    const d = e.detail ? `（${e.detail.slice(0, 300)}）` : '';
    return `${e.message}${d}`;
  }
  return String((e as Error)?.message || e);
}

function httpMessage(status: number): string {
  if (status === 401 || status === 403) return `平台拒绝了请求（${status}）：API Key 无效、没有开通该模型，或中转拒绝了本站来源`;
  if (status === 404) return `找不到接口或模型（404）：检查 baseURL 和模型名`;
  if (status === 413) return `请求体太大（413）：图片过大，或部署平台限制了请求体大小`;
  if (status === 429) return `请求太频繁或额度不足（429）`;
  if (status >= 500) return `平台或中转出错（${status}）`;
  return `请求失败（${status}）`;
}

export async function chat(opts: ChatOptions): Promise<ChatResult> {
  const s = await loadSettings();
  const model = opts.model || (opts.role === 'sheet' ? s.models.sheet || s.models.vision : s.models[opts.role]);
  const transport = opts.transport || s.transport;
  if (/deepseek.*pro/i.test(model) && opts.messages.some(m=>Array.isArray(m.content)&&m.content.some(x=>x.type==='image_url'))) throw new LlmError('config','Pro 不支持图片，请配置视觉模型');
  const prov = providerFor(s, opts.role);
  const where = prov.override ? `「${opts.role}」角色单独设置的` : '';
  if (!prov.apiKey) throw new LlmError('config', `还没有填写${where} API Key（设置页）`);
  if (!prov.baseURL) throw new LlmError('config', `还没有填写${where} baseURL（设置页）`);
  if (!model) throw new LlmError('config', `还没有为「${opts.role}」角色填写模型名（设置页）`);

  const target = prov.baseURL.replace(/\/+$/, '') + '/chat/completions';
  const stream = opts.stream ?? true;
  let extra: Record<string, unknown> = {};
  if (s.extraBody[opts.role]?.trim()) {
    try {
      extra = JSON.parse(s.extraBody[opts.role]);
    } catch {
      throw new LlmError('config', `「${opts.role}」的附加参数不是合法 JSON`);
    }
  }
  const messages = opts.role === 'sheet' && prov.platform === 'deepseek'
    ? opts.messages.map((message) => Array.isArray(message.content)
      ? { ...message, content: message.content.map((part) => part.type === 'image_url' ? { ...part, image_url: { ...part.image_url, detail: 'original' as const } } : part) }
      : message)
    : opts.messages;
  const body: Record<string, unknown> = {
    model,
    messages,
    stream,
    ...(stream ? { stream_options: { include_usage: true } } : {}),
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
    ...extra,
    ...(opts.extra || {}),
    ...(opts.webSearch ? { tools: [{ type: 'deepseek_web_search' }] } : {}),
  };
  if (/deepseek.*pro/i.test(String(body.model)) && JSON.stringify(body.messages).includes("\"image_url\"")) throw new LlmError("config","Pro 不支持图片");
  const bodyText = JSON.stringify(body);
  const headers: Record<string, string> = {
    authorization: `Bearer ${prov.apiKey}`,
    'content-type': 'application/json',
    accept: stream ? 'text/event-stream' : 'application/json',
  };
  let url = target;
  if (transport === 'relay') {
    url = s.relayURL || '/api/llm';
    headers['x-target-url'] = target;
  }

  const ctrl = new AbortController();
  const timeoutMs = opts.timeoutMs ?? s.timeoutMs;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const onAbort = () => ctrl.abort();
  if (opts.signal?.aborted) ctrl.abort();
  else opts.signal?.addEventListener('abort', onAbort);

  const t0 = performance.now();
  let firstTokenMs: number | null = null;
  let text = '';
  let reasoning = '';
  let inTokens = 0;
  let outTokens = 0;
  let reasoningTokens = 0;
  let cacheHitTokens = 0;
  let sourceMsg: any = {};
  let finishReason: string | undefined;
  const readUsage = (u: any) => {
    if (!u) return;
    inTokens = u.prompt_tokens ?? inTokens;
    outTokens = u.completion_tokens ?? outTokens;
    reasoningTokens = u.completion_tokens_details?.reasoning_tokens ?? reasoningTokens;
    cacheHitTokens = u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? cacheHitTokens;
  };
  let ok = false;
  try {
    let res: Response;
    try {
      res = await fetch(url, { method: 'POST', headers, body: bodyText, signal: ctrl.signal });
    } catch (e) {
      if (timedOut) throw new LlmError('timeout', `超时（${Math.round(timeoutMs / 1000)} 秒）`);
      if (opts.signal?.aborted) throw new LlmError('abort', '已取消');
      throw new LlmError(
        'network',
        transport === 'direct'
          ? '网络错误：很可能是平台不允许浏览器跨域直连（CORS），请改用「中转」'
          : '网络错误：连不上中转函数',
        undefined,
        String((e as Error)?.message || e),
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new LlmError('http', httpMessage(res.status), res.status, detail);
    }
    const ctype = res.headers.get('content-type') || '';
    if (stream && res.body && ctype.includes('event-stream')) {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      const parser = new SSEParser();
      const handle = (payloads: string[]) => {
        for (const p of payloads) {
          if (p === '[DONE]') continue;
          let j: any;
          try {
            j = JSON.parse(p);
          } catch {
            continue;
          }
          if (j.error) throw new LlmError('http', '平台在流中返回错误', undefined, JSON.stringify(j.error));
          const choice = j.choices?.[0];
          finishReason = choice?.finish_reason ?? finishReason;
          const d = choice?.delta;
          if (d?.annotations) sourceMsg.annotations = [...(sourceMsg.annotations || []), ...d.annotations];
          if (d?.server_tool_calls) sourceMsg.server_tool_calls = d.server_tool_calls;
          if (d) {
            if (d.content) text += d.content;
            if (d.reasoning_content) reasoning += d.reasoning_content;
            if ((d.content || d.reasoning_content) && firstTokenMs === null) firstTokenMs = performance.now() - t0;
          }
          readUsage(j.usage);
        }
      };
      for (;;) {
        let r: ReadableStreamReadResult<Uint8Array>;
        try {
          r = await reader.read();
        } catch (e) {
          if (timedOut) throw new LlmError('timeout', `超时（${Math.round(timeoutMs / 1000)} 秒），已收到部分内容`);
          if (opts.signal?.aborted) throw new LlmError('abort', '已取消');
          throw new LlmError('network', '流式响应中途断开', undefined, String((e as Error)?.message || e));
        }
        if (r.done) break;
        handle(parser.push(dec.decode(r.value, { stream: true })));
        opts.onDelta?.(text, reasoning);
      }
      handle(parser.flush());
    } else {
      const raw = await res.text();
      let j: any;
      try {
        j = JSON.parse(raw);
      } catch {
        throw new LlmError('parse', '平台返回的不是 JSON', res.status, raw.slice(0, 300));
      }
      finishReason = j.choices?.[0]?.finish_reason;
      text = j.choices?.[0]?.message?.content ?? '';
      reasoning = j.choices?.[0]?.message?.reasoning_content ?? '';
      sourceMsg = j.choices?.[0]?.message || {};
      readUsage(j.usage);
      firstTokenMs = performance.now() - t0;
      opts.onDelta?.(text, reasoning);
    }
    if (opts.maxTokens && finishReason === 'length') {
      throw new LlmError('parse', '模型输出被截断（达到 token 上限）。请缩小问题范围，或选择详细讲解后重试。');
    }
    ok = true;
    return {
      text,
      reasoning,
      model,
      transport,
      inTokens,
      outTokens,
      cacheHitTokens,
      ms: performance.now() - t0,
      firstTokenMs,
      requestBytes: new Blob([bodyText]).size,
      ...collectSources(sourceMsg),
    };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
    db.usage
      .add({ at: Date.now(), role: opts.role, model, inTokens, outTokens,reasoningTokens, cacheHitTokens, purpose: opts.purpose, transport, ok })
      .catch(() => {});
  }
}

/** 只测中转能收多大的请求体（不调用模型、不花钱） */
export async function probeRelay(bytes: number): Promise<{ ok: boolean; status: number; received?: number; ms: number; error?: string }> {
  const s = await loadSettings();
  const t0 = performance.now();
  try {
    const res = await fetch(s.relayURL || '/api/llm', {
      method: 'POST',
      headers: { 'x-relay-probe': '1', 'content-type': 'application/octet-stream' },
      body: new Uint8Array(bytes),
    });
    const ms = performance.now() - t0;
    if (!res.ok) return { ok: false, status: res.status, ms, error: (await res.text()).slice(0, 200) };
    const j = await res.json();
    return { ok: j.receivedBytes === bytes, status: res.status, received: j.receivedBytes, ms };
  } catch (e) {
    return { ok: false, status: 0, ms: performance.now() - t0, error: String((e as Error)?.message || e) };
  }
}
