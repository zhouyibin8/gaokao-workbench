/**
 * 无状态 LLM 中转（/api/llm）—— 与部署平台无关的核心逻辑。
 *
 * 职责（SPEC 2.3）：
 *  - 接收前端请求，API Key 放在请求头 Authorization 里，原样转发到模型平台；
 *  - 把（流式）响应原样返回；
 *  - 不存储 Key，不记录请求内容（本文件没有任何 console.log / 持久化）；
 *  - 只接受本站 Origin 的请求；
 *  - 只转发到白名单内的平台域名，且只允许 chat/completions 路径，避免被当成开放代理。
 *
 * 前端约定：
 *  POST /api/llm
 *  Authorization: Bearer <key>
 *  X-Target-URL: https://ark.cn-beijing.volces.com/api/v3/chat/completions
 *  Content-Type: application/json
 *
 *  Phase 0 探测：加请求头 X-Relay-Probe: 1 时不转发，只返回收到的请求体字节数，
 *  用来测部署平台对请求体大小的限制（不消耗 token）。
 */

export const DEFAULT_UPSTREAMS = [
  'api.deepseek.com', // DeepSeek
  'ark.cn-beijing.volces.com', // 火山方舟
  'dashscope.aliyuncs.com', // 阿里云百炼（北京）
];

const PASS_REQ_HEADERS = ['authorization', 'content-type', 'accept'];
const PASS_RES_HEADERS = ['content-type', 'cache-control', 'x-request-id', 'x-dashscope-request-id'];

function parseList(v) {
  if (!v) return [];
  return String(v)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * @param {Request} request
 * @param {{ ALLOWED_ORIGINS?: string, ALLOWED_UPSTREAMS?: string, ALLOW_HTTP_UPSTREAM?: string }} [env]
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<Response>}
 */
export async function handleRelay(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  const allowedOrigins = parseList(env.ALLOWED_ORIGINS);
  // 未配置 ALLOWED_ORIGINS 时，只允许与本函数同源的页面调用。
  const originOk = origin
    ? allowedOrigins.length
      ? allowedOrigins.includes(origin)
      : origin === url.origin
    : false;

  const cors = originOk
    ? {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'authorization, content-type, accept, x-target-url, x-relay-probe',
        'access-control-max-age': '600',
        vary: 'origin',
      }
    : {};

  const json = (status, body) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors },
    });

  if (!originOk) return json(403, { error: { code: 'relay_origin_forbidden', message: '中转只接受本站页面的请求' } });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json(405, { error: { code: 'relay_method', message: '只支持 POST' } });

  if (request.headers.get('x-relay-probe') === '1') {
    const buf = await request.arrayBuffer();
    return json(200, { probe: true, receivedBytes: buf.byteLength });
  }

  const target = request.headers.get('x-target-url');
  let t;
  try {
    t = new URL(target || '');
  } catch {
    return json(400, { error: { code: 'relay_bad_target', message: '缺少或无效的 X-Target-URL' } });
  }
  const upstreams = [...DEFAULT_UPSTREAMS, ...parseList(env.ALLOWED_UPSTREAMS)];
  const httpOk = env.ALLOW_HTTP_UPSTREAM === '1' && t.protocol === 'http:';
  if (!(t.protocol === 'https:' || httpOk) || !upstreams.includes(t.hostname)) {
    return json(400, { error: { code: 'relay_target_forbidden', message: `目标域名不在白名单：${t.hostname}` } });
  }
  if (!/\/chat\/completions\/?$/.test(t.pathname) || t.search) {
    return json(400, { error: { code: 'relay_path_forbidden', message: '只允许转发 chat/completions' } });
  }
  if (!request.headers.get('authorization')) {
    return json(401, { error: { code: 'relay_no_key', message: '缺少 Authorization 请求头' } });
  }

  const headers = new Headers();
  for (const h of PASS_REQ_HEADERS) {
    const v = request.headers.get(h);
    if (v) headers.set(h, v);
  }

  let upstream;
  try {
    upstream = await fetchImpl(t.toString(), {
      method: 'POST',
      headers,
      body: request.body,
      // Node/undici 需要 duplex；边缘运行时会忽略未知字段
      duplex: 'half',
      signal: request.signal,
    });
  } catch (e) {
    return json(502, { error: { code: 'relay_upstream_unreachable', message: '中转无法连接模型平台' } });
  }

  const resHeaders = new Headers(cors);
  for (const h of PASS_RES_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) resHeaders.set(h, v);
  }
  resHeaders.set('cache-control', 'no-store');
  resHeaders.set('x-relay', '1');
  return new Response(upstream.body, { status: upstream.status, headers: resHeaders });
}
