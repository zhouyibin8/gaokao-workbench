/** 测试用的假 GitHub：只实现工作台用到的几个接口（contents 读写、git blob/tree/commit/ref、列目录） */
export function fakeGithub(repo = 'a/b') {
  const files = new Map<string, Uint8Array>();
  let head = 'c0';
  let commits = 0;
  const log: { method: string; path: string }[] = [];
  const blobs = new Map<string, Uint8Array>();
  const trees = new Map<string, { path: string; sha: string }[]>();
  const pending = new Map<string, { path: string; sha: string }[]>();
  const sha = (b: Uint8Array) => 's' + b.length + '_' + Array.from(b.slice(0, 16)).reduce((a, x) => (a * 31 + x) >>> 0, 7).toString(16);
  const b64d = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method || 'GET';
    const base = `/repos/${repo}`;
    if (!url.pathname.startsWith(base)) return new Response('', { status: 404 });
    const p = decodeURIComponent(url.pathname.slice(base.length));
    log.push({ method, path: p });
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const raw = String((init?.headers as Record<string, string>)?.Accept || '').includes('raw');
    if (p === '' && method === 'GET') return json({ default_branch: 'main' });
    if (p.startsWith('/contents/')) {
      const path = p.slice('/contents/'.length).replace(/\/$/, '');
      if (method === 'PUT') {
        files.set(path, b64d(body.content));
        commits++;
        return json({}, 201);
      }
      const hit = files.get(path);
      if (hit) return raw ? new Response(hit as BlobPart) : json({ sha: sha(hit), content: '' });
      const kids = [...files.keys()].filter((k) => (path ? k.startsWith(path + '/') : true)).map((k) => k.slice(path ? path.length + 1 : 0));
      if (!kids.length) return new Response('', { status: 404 });
      const names = [...new Set(kids.map((k) => k.split('/')[0]))];
      return json(names.map((n) => ({ name: n, type: kids.includes(n) ? 'file' : 'dir', sha: 'dir:' + (path ? path + '/' : '') + n })));
    }
    if (p.startsWith('/git/trees/') && method === 'GET') {
      const dir = p.slice('/git/trees/'.length).replace(/^dir:/, '');
      const tree = [...files.entries()].filter(([k]) => k.startsWith(dir + '/') && !k.slice(dir.length + 1).includes('/')).map(([k, v]) => ({ path: k.slice(dir.length + 1), type: 'blob', sha: sha(v) }));
      return json({ tree });
    }
    if (p === '/git/blobs') {
      const b = b64d(body.content);
      const s = sha(b);
      blobs.set(s, b);
      return json({ sha: s }, 201);
    }
    if (p === '/git/ref/heads/main') return json({ object: { sha: head } });
    if (p.startsWith('/git/commits/') && method === 'GET') return json({ tree: { sha: 't-' + head } });
    if (p === '/git/trees') {
      const t = 't' + trees.size + 1;
      trees.set(t, body.tree);
      return json({ sha: t }, 201);
    }
    if (p === '/git/commits') {
      const c = 'c' + (commits + 1) + '_' + Math.random().toString(36).slice(2, 6);
      pending.set(c, trees.get(body.tree) || []);
      return json({ sha: c }, 201);
    }
    if (p === '/git/refs/heads/main' && method === 'PATCH') {
      const t = pending.get(body.sha) || [];
      for (const x of t) files.set(x.path, blobs.get(x.sha)!);
      head = body.sha;
      commits++;
      return json({ object: { sha: head } });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;
  return { f, files, log, commits: () => commits, text: (p: string) => (files.has(p) ? new TextDecoder().decode(files.get(p)) : undefined) };
}
