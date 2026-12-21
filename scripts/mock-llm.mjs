// 本地模拟的 OpenAI 兼容接口。默认不带 CORS 头（模拟"平台不允许浏览器直连"）；
// MOCK_CORS=1 时允许跨域（模拟 DeepSeek，可直连）。
// 只用于开发自测：node scripts/mock-llm.mjs  → http://127.0.0.1:8787/v1/chat/completions
import http from 'node:http';

const PORT = Number(process.env.PORT || 8787);

function hasImageBody(body) {
  return body.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'));
}

function reply(body) {
  const sys = body.messages.find((m) => m.role === 'system')?.content || '';
  const user = body.messages.find((m) => m.role === 'user')?.content;
  const hasImage = Array.isArray(user) && user.some((p) => p.type === 'image_url');
  if (sys.includes('语文作文')) return JSON.stringify({ title: '坚持', text: '我们要再接再厉，不断的前进。\n\n第二段【?】内容。', unclear_count: 1 });
  if (sys.includes('英语作文')) return JSON.stringify({ title: '', text: 'Yesterday I go to the library.', unclear_count: 0 });
  if (sys.includes('手写解题过程')) return JSON.stringify({ text: '$F=ma=2\\times 3=5\\,\\text{N}$', unclear_count: 0 });
  if (sys.includes('题目照片')) return JSON.stringify({ stem_markdown: '已知集合 $A=\\{x\\mid x^2-3x+2<0\\}$，则 $\\ce{H2SO4}$ 与 [图1]（　）', options: ['$\\{1\\}$', '$\\{2\\}$'], figures: ['[图1]'], has_handwriting: true, unclear_count: 0 });
  if (sys.includes('课本')) return JSON.stringify({ printed_page: 12, markdown: '## 第1节 细胞是生命活动的基本单位\n\n细胞是生物体结构和功能的基本单位。' });
  if (hasImage) return '{"color":"红色"}';
  if (typeof user === 'string' && user.includes('600 字')) return '细胞膜主要由脂质和蛋白质组成。'.repeat(40);
  return '{"ok":true,"msg":"你好"}';
}

http
  .createServer(async (req, res) => {
    if (process.env.MOCK_CORS === '1' && req.headers.origin) {
      res.setHeader('access-control-allow-origin', req.headers.origin);
      res.setHeader('access-control-allow-methods', 'POST');
      res.setHeader('access-control-allow-headers', 'authorization,content-type');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204); // 故意不返回 Access-Control-Allow-*
      return res.end();
    }
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
      res.writeHead(404);
      return res.end();
    }
    if (req.headers.authorization !== 'Bearer test-key') {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end('{"error":{"message":"invalid api key"}}');
    }
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    const text = reply(body);
    const usage = { prompt_tokens: Math.round(raw.length / 4), completion_tokens: text.length, prompt_cache_hit_tokens: 64, total_tokens: 0 };
    if (req.url.startsWith('/vision/') && !hasImageBody(body)) usage.completion_tokens = -1; // 标记：文字请求不该走 vision 平台
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text } }], usage }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    const pieces = text.match(/[\s\S]{1,8}/g) || [];
    for (const p of pieces) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`);
      await new Promise((r) => setTimeout(r, 5));
    }
    res.write(`data: ${JSON.stringify({ choices: [], usage })}\n\n`);
    res.end('data: [DONE]\n\n');
  })
  .listen(PORT, '127.0.0.1', () => console.log(`mock LLM on http://127.0.0.1:${PORT}/v1`));
