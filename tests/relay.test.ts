import { describe, it, expect, vi } from 'vitest';
import { handleRelay } from '../relay/core.js';

const SITE = 'https://xuexi.example.cn';
const ARK = 'https://ark.cn-beijing.volces.com/api/v3/chat/completions';

function req(init: { method?: string; origin?: string | null; headers?: Record<string, string>; body?: string } = {}) {
  const h: Record<string, string> = { ...(init.headers || {}) };
  if (init.origin !== null) h.origin = init.origin ?? SITE;
  return new Request(SITE + '/api/llm', { method: init.method ?? 'POST', headers: h, body: init.body });
}

describe('relay', () => {
  it('rejects foreign origins and missing origin', async () => {
    expect((await handleRelay(req({ origin: 'https://evil.com' }))).status).toBe(403);
    expect((await handleRelay(req({ origin: null }))).status).toBe(403);
  });

  it('accepts configured origins', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    const r = await handleRelay(
      req({ origin: 'http://localhost:5173', headers: { 'x-target-url': ARK, authorization: 'Bearer k' }, body: '{}' }),
      { ALLOWED_ORIGINS: 'http://localhost:5173' },
      f,
    );
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });

  it('answers preflight', async () => {
    const r = await handleRelay(req({ method: 'OPTIONS' }));
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-headers')).toContain('x-target-url');
  });

  it('refuses non-whitelisted hosts and paths', async () => {
    const f = vi.fn();
    const bad = ['https://api.openai.com/v1/chat/completions', 'https://ark.cn-beijing.volces.com/api/v3/files', 'http://ark.cn-beijing.volces.com/api/v3/chat/completions', 'not a url'];
    for (const t of bad) {
      const r = await handleRelay(req({ headers: { 'x-target-url': t, authorization: 'Bearer k' }, body: '{}' }), {}, f);
      expect(r.status).toBe(400);
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('allows DeepSeek by default', async () => {
    const f = vi.fn(async () => new Response('{}'));
    const r = await handleRelay(req({ headers: { 'x-target-url': 'https://api.deepseek.com/chat/completions', authorization: 'Bearer k' }, body: '{}' }), {}, f);
    expect(r.status).toBe(200);
  });

  it('requires a key', async () => {
    const r = await handleRelay(req({ headers: { 'x-target-url': ARK }, body: '{}' }), {}, vi.fn());
    expect(r.status).toBe(401);
  });

  it('forwards only allowed headers and streams the body back', async () => {
    let seen: Headers | undefined;
    let seenBody = '';
    const f = vi.fn(async (_u: any, init?: RequestInit) => {
      seen = new Headers(init!.headers);
      seenBody = await new Response(init!.body).text();
      return new Response('data: {"x":1}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'set-cookie': 'a=b' },
      });
    });
    const r = await handleRelay(
      req({ headers: { 'x-target-url': ARK, authorization: 'Bearer sk-1', 'content-type': 'application/json', cookie: 'c=d' }, body: '{"a":1}' }),
      {},
      f,
    );
    expect((f.mock.calls[0] as any[])[0]).toBe(ARK);
    expect(seen!.get('authorization')).toBe('Bearer sk-1');
    expect(seen!.get('cookie')).toBeNull();
    expect(seenBody).toBe('{"a":1}');
    expect(r.headers.get('content-type')).toBe('text/event-stream');
    expect(r.headers.get('set-cookie')).toBeNull();
    expect(await r.text()).toContain('[DONE]');
  });

  it('passes upstream error status through', async () => {
    const f = vi.fn(async () => new Response('{"error":{"message":"bad key"}}', { status: 401, headers: { 'content-type': 'application/json' } }));
    const r = await handleRelay(req({ headers: { 'x-target-url': ARK, authorization: 'Bearer x' }, body: '{}' }), {}, f);
    expect(r.status).toBe(401);
  });

  it('probe mode counts bytes without forwarding', async () => {
    const f = vi.fn();
    const r = await handleRelay(req({ headers: { 'x-relay-probe': '1' }, body: 'x'.repeat(12345) }), {}, f);
    expect(await r.json()).toEqual({ probe: true, receivedBytes: 12345 });
    expect(f).not.toHaveBeenCalled();
  });

  it('allows extra upstreams from env (for local mock)', async () => {
    const f = vi.fn(async () => new Response('{}'));
    const r = await handleRelay(
      req({ headers: { 'x-target-url': 'http://127.0.0.1:8787/v1/chat/completions', authorization: 'Bearer k' }, body: '{}' }),
      { ALLOWED_UPSTREAMS: '127.0.0.1', ALLOW_HTTP_UPSTREAM: '1' },
      f,
    );
    expect(r.status).toBe(200);
  });
});
