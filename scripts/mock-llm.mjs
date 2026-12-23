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
  const userText = typeof user === 'string' ? user : Array.isArray(user) ? user.filter((p) => p.type === 'text').map((p) => p.text).join('\n') : '';
  const hasImage = Array.isArray(user) && user.some((p) => p.type === 'image_url');
  if (sys.includes('给学生讲这道题')) {
    const last = Array.isArray(body?.messages) ? body.messages[body.messages.length - 1] : null;
    const lastText = typeof last?.content === 'string' ? last.content : '';
    if (lastText.includes('【追问】')) return '因为 $a^2=4$ 时 $a$ 可以是 $\\pm 2$，第二步平方后要把负根也考虑进去。';
    return '**答案**：B\n\n**思路**：先沿斜面分解重力。\n\n**解析**：\n\n$$a=g\\sin\\theta=5\\,\\text{m/s}^2$$\n\n**你错在哪**：你选了 C，把 $\\sin\\theta$ 写成了 $\\cos\\theta$。';
  }
  if (sys.includes('把学生作文里改好的句子变成仿写任务')) {
    const n = (userText.match(/^\d+\. 原句/gm) || []).length || 1;
    return JSON.stringify({ items: Array.from({ length: n }, (_, i) => ({ pattern: i ? 'It is … that …' : 'Not only …, but also …', why: '递进有层次', tasks: [{ topic: '校园活动', cue: '写你参加的一次社团活动带来的两点收获' }, { topic: '环保', cue: '写垃圾分类对社区的两个好处' }] })) });
  }
  if (sys.includes('把照片里的英文原样转写')) return JSON.stringify({ text: 'The old library was quiet.\nShe wandered between the shelves, looking for a book about ancient maps.\n\nIn the end she gave up and went home.' });
  // ---- Phase 2 ----
  if (sys.includes('高中英语词典')) {
    const word = (/词：(.+)/.exec(user) || [])[1]?.trim() || 'word';
    const LEMMA = { went: 'go', libraries: 'library', ran: 'run' };
    const lemma = LEMMA[word.toLowerCase()] || word.toLowerCase();
    const phrase = /\s/.test(lemma);
    return JSON.stringify({
      lemma,
      is_phrase: phrase,
      phonetic: phrase ? {} : { uk: `/ˈ${lemma}/`, us: `ˈ${lemma}` },
      senses: [
        { pos: phrase ? '' : 'v.', zh: `${lemma} 的常用义` },
        { pos: phrase ? '' : 'n.', zh: `${lemma} 的第二义` },
      ],
      sense: /yesterday/i.test(user) ? 0 : 1,
      forms: lemma === 'go' ? { past: 'went', pp: 'gone', third: 'goes' } : {},
      derivatives: [{ word: `${lemma}er`, pos: 'n.', zh: '派生' }],
      collocations: [{ phrase: `${lemma} on`, zh: '继续' }],
      confusables: [],
    });
  }
  if (sys.includes('判断句子里这个词')) return JSON.stringify({ sense: 1 });
  if (sys.includes('归到一个话题')) {
    const words = String(user).split(',').map((w) => w.trim()).filter(Boolean);
    return JSON.stringify({ topics: Object.fromEntries(words.map((w, i) => [w, i % 2 ? '学校与学习' : '旅行与交通'])) });
  }
  if (sys.includes('语法填空题里学生做错的空')) return JSON.stringify({ cards: [{ sentence: 'The flowers come in ___ colours.', hint: 'vary', answer: 'various', rule: '形容词修饰名词' }, { sentence: 'She was the first ___ the top.', hint: 'reach', answer: 'to reach', rule: 'the first 后用不定式作定语' }] });
  if (sys.includes('拆解这个英语长难句')) return JSON.stringify({ trunk: 'The number is on the decline', parts: [{ text: 'of students', role: '介词短语作定语，修饰 number' }, { text: 'who walk to school', role: '定语从句修饰 students' }], translation: '步行上学的学生人数在下降。' });
  if (sys.includes('批改名篇名句默写')) return JSON.stringify({ transcript: '浊酒一杯家万里，燕然未勒归无记', correct: false, errors: [{ wrote: '记', should: '计', hint: '「归无计」：没有办法回去' }] });
  if (sys.includes('按采分点给分')) return JSON.stringify({ points: [{ text: '抗原刺激 B 细胞', hit: true, note: '' }, { text: 'B 细胞增殖分化为浆细胞', hit: false, note: '没写增殖分化' }, { text: '浆细胞分泌抗体', hit: true, note: '' }], rewrite: '抗原刺激 B 细胞，B 细胞增殖分化为浆细胞，浆细胞分泌抗体。' });
  if (sys.includes('工艺流程题拆成微卡片')) return JSON.stringify({ cards: [{ cond: '加入 H₂O₂', purpose: '将 Fe²⁺ 氧化为 Fe³⁺，便于调 pH 除去', eq: '$\\ce{2Fe^2+ + H2O2 + 2H+ = 2Fe^3+ + 2H2O}$' }, { cond: '调 pH 至 3.7', purpose: '使 Fe³⁺ 完全沉淀为 Fe(OH)₃ 而 Cu²⁺ 不沉淀', eq: '' }] });
  if (sys.includes('常规通法 vs 考场快解')) return JSON.stringify({ normal: '1. 列方程 2. 联立求解', quick: '取特殊值 $x=0$ 代入排除', saves: '省掉了联立消元', limits: '只适用于选择题' });
  if (sys.includes('图片是学生重做')) return JSON.stringify({ correct: false, comment: '第二步把 sinθ 写成了 cosθ' });
  if (sys.includes('存进笔记')) {
    if (sys.includes('压成一句话')) return '遇到等差乘等比，先错位相减，最后一项别漏。';
    if (sys.includes('转成 Markdown')) return '牛顿第二定律：$F=ma$';
    return '**错位相减**\n- 乘公比后错一位相减\n- 最后一项单独减';
  }
  if (sys.includes('待整理摘录')) {
    const md = String(user);
    const keep = [...md.matchAll(/!\[[^\]]*\]\(img:[\w-]+\)|\[📎 [^\]]*\]\(#\/[^)]+\)/g)].map((m) => m[0]);
    const head = md.split('## 📥 待整理摘录')[0].trim();
    return `${head}\n\n## 摘录归并\n\n- 已归并的要点\n\n${keep.join('\n\n')}`;
  }
  if (sys.includes('知识笔记')) {
    if (sys.includes('生物')) return '# 分泌蛋白的合成和运输\n\n## 课本要点\n\n- 分泌蛋白先在内质网加工，再到高尔基体【必修1 第52页】\n\n## 易混概念对比\n\n| 细胞器 | 作用 |\n|---|---|\n| 内质网 | 加工 |\n| 高尔基体 | 再加工、分类 |';
    return '# 定语从句\n\n## 规则要点\n\n- 先行词是物用 which / that\n\n## 我的错句 → 改正\n\n| 我写的 | 改正 |\n|---|---|\n| the book who | the book which |';
  }
  if (sys.includes('学习教练')) return '1. 物理「受力分析」错因最多：每天做 2 道斜面题并画受力图。\n2. 把到期的复习做完。\n3. 数学每周重做 3 道错题。';
  if (sys.includes('阅卷老师')) {
    const lines = String(user).split('\n').map((l) => /^\[(\d+)\] (.*)$/.exec(l)).filter(Boolean).map((m) => ({ i: Number(m[1]), t: m[2] }));
    const find = (frag) => lines.find((l) => l.t.includes(frag));
    const anns = [];
    const add = (frag, a) => {
      const l = find(frag);
      if (l) anns.push({ i: a.wrongIndex ? l.i + 1 : l.i, original: frag, suggestion: '', comment: '', ...a, wrongIndex: undefined });
    };
    if (sys.includes('英语')) {
      add('go', { type: '病句', grammar: '时态', suggestion: 'went', comment: '昨天发生的事用一般过去时' });
      add('libary', { type: '错别字', suggestion: 'library', comment: '拼写' });
      add('borrowed', { type: '亮点', comment: '用词准确' });
      add('very good', { type: '表达提升', suggestion: 'rewarding', comment: '换个更高级的词' });
      const cont = sys.includes('读后续写') && String(user).includes('【阅读原文】')
        ? { dims: { 情节衔接: 3, 伏笔呼应: 2, 动作与情绪描写: 2, 语言: 3 }, dimNotes: { 情节衔接: '第一段结尾没有引出第二段段首句', 伏笔呼应: '原文里的旧相机没有用上', 动作与情绪描写: 'He was very happy 直接说情绪', 语言: '有时态错误' } }
        : {};
      return JSON.stringify({ annotations: anns, score: 9, band: '第三档', overall: '内容基本完整，有时态错误。', upgrades: ['注意时态一致', '加一两个高级句式', '结尾呼应开头'], best: { i: lines.length - 1, why: '结尾自然' }, ...cont });
    }
    add('在接再厉', { type: '错别字', suggestion: '再接再厉', comment: '「再」不是「在」' });
    add('不断的', { type: '用词', suggestion: '不断地', comment: '修饰动词用「地」', wrongIndex: true });
    add('坚持是', { type: '亮点', comment: '开门见山点题' });
    anns.push({ i: 0, type: '病句', original: '不存在的片段', suggestion: '', comment: '应被丢弃' });
    return JSON.stringify({ annotations: anns, scores: { 内容: 15, 表达: 14, 发展: 12 }, overall: '中心明确，论证略单薄。', upgrades: ['补一个具体事例', '第二段加分析', '结尾升华'], best: { i: 0, why: '开头点题' } });
  }
  // ---- Phase 1 ----
  if (sys.includes('把题目照片转写成文字')) {
    const text = Array.isArray(user) ? user.find((p) => p.type === 'text')?.text || '' : '';
    if (text.includes('共 2 张'))
      return JSON.stringify({
        stem_markdown: '如图 [图1]，质量 $m=2\\,\\text{kg}$ 的物块从倾角 $\\theta=37^\\circ$ 的斜面顶端由静止滑下，动摩擦因数 $\\mu=0.5$。(1) 求物块下滑的加速度；(2) 斜面长 $L=4\\,\\text{m}$，求到达底端的速度大小。',
        options: [],
      });
    return JSON.stringify({
      stem_markdown: '如图，物体沿光滑斜面 [图1] 由静止下滑，斜面倾角 $\\theta=30^\\circ$，$g=10\\,\\text{m/s}^2$，则加速度大小为（　）',
      options: ['A. $2\\,\\text{m/s}^2$', 'B. $5\\,\\text{m/s}^2$', 'C. $8\\,\\text{m/s}^2$', 'D. $10\\,\\text{m/s}^2$'],
    });
  }
  if (sys.includes('这道题的答案')) return JSON.stringify({ answer: 'B', markdown: '$a=g\\sin\\theta=5\\,\\text{m/s}^2$' });
  if (sys.includes('标注。')) return JSON.stringify({ nodes: [3], type: 0, difficulty: 2 });
  if (sys.includes('只判这一句')) return JSON.stringify((userText.split('【学生改写】')[1] || '').includes('went') ? { fixed: true, new_issue: '', comment: '时态改对了。', better: 'Yesterday I went to the park with my sister.' } : { fixed: false, new_issue: '', comment: 'go 还是现在时，应该用过去时。', better: '' });
  if (sys.includes('批改一整页作业')) {
    const key = sys.includes('答案页');
    return JSON.stringify({ questions: [
      { no: '1', box: [0, 0, 1000, 320], figures: [], stem_markdown: '$1+1=$（　）', options: ['1', '2', '3', '4'], mine: 'B', answer: 'B', key_source: key ? '答案页' : 'AI', verdict: '对', note: '' },
      { no: '2', box: [0, 330, 1000, 650], figures: [[600, 360, 900, 620]], stem_markdown: '如图 [图1]，$2\\times 3=$（　）', options: ['5', '6', '8', '9'], mine: 'A', answer: 'B', key_source: key ? '答案页' : 'AI', verdict: '错', note: '乘法算成了加法' },
      { no: '3', box: [0, 660, 1000, 1000], figures: [], stem_markdown: '解方程 $x^2=4$。', options: [], mine: '', answer: '$x=\\pm 2$', key_source: 'AI', verdict: '未作答', note: '' },
    ] });
  }
  if (sys.includes('三重表征')) return JSON.stringify({ macro: '溶液由黄色变为红褐色沉淀', micro: '$\\ce{Fe^3+}$ 与 $\\ce{OH-}$ 结合成难溶的氢氧化铁', symbol: '$\\ce{Fe^3+ + 3OH- -> Fe(OH)3 v}$' });
  if (sys.includes('诊断学生的题')) {
    const bio = sys.includes('生物硬规则');
    const local = bio && userText.includes('【课本摘录】');
    const entry = sys.includes('outcome：') ? { nodes: [3], type: 0, difficulty: 2, outcome: '做错', answer: 'B', mine: 'C' } : {};
    return JSON.stringify({
      ...entry,
      error_step: '$a=g\\cos\\theta$',
      cause_codes: bio ? ['K-B2'] : ['M-P1'],
      agrees: false,
      reason: '把重力沿斜面的分力算成了垂直分力。',
      hints: ['先画受力图，看哪个力沿斜面。', '沿斜面方向只有 $mg\\sin\\theta$。'],
      solution: local
        ? '分泌蛋白在核糖体上合成，经内质网加工后运到高尔基体【必修1 第52页】。线粒体是有氧呼吸的主要场所【必修1 第99页】。光合作用的暗反应需要光【必修1 第52页】'
        : bio
        ? '线粒体是有氧呼吸的主要场所【必修1 第3章第2节】。叶绿体……【必修1 第9章第1节】'
        : '(1) 沿斜面方向受力分析：\n$$ma=mg\\sin\\theta$$\n得 $a=5\\,\\text{m/s}^2$。(2) 所以选 B。',
      suspect_answer_key: false,
      ...(sys.includes('refute：') && !bio ? { refute: { intuition: '斜面越陡，物体对斜面的压力越大', why: '压力 $N=mg\\cos\\theta$，θ 越大 cosθ 越小，压力反而越小', textbook: '物体静止在斜面上时，重力可分解为沿斜面的分力和垂直斜面的分力' } } : {}),
      core: local ? '分泌蛋白先到内质网加工，再到高尔基体【必修1 第52页】' : bio ? '线粒体是有氧呼吸的主要场所【必修1 第3章第2节】' : '光滑斜面上 a = g sinθ，先分解重力再列牛二',
    });
  }
  if (sys.includes('一句最核心的话')) return JSON.stringify(sys.includes('遇到【题目特征】') ? { core: '遇到斜面上的物块，先沿斜面和垂直斜面分解重力，别漏摩擦力方向', key_step: '先写 mg sinθ − f = ma' } : { core: '斜面问题先沿斜面、垂直斜面分解重力' });
  if (sys.includes('命题老师')) {
    globalThis.__variantN = (globalThis.__variantN || 0) + 1;
    return JSON.stringify({ stem: '光滑斜面倾角 $37^\\circ$，$g=10$，物体下滑加速度为（　）', options: ['$4$', '$6$', '$8$', '$10$'], answer: 'B', solution: '$a=g\\sin37^\\circ=6$', changed: '改了倾角' });
  }
  if (sys.includes('独立解这道')) return JSON.stringify({ answer: process.env.MOCK_VARIANT_WRONG ? 'C' : 'B' });
  if (sys.includes('语文作文')) return JSON.stringify({ title: '坚持', text: '我们要再接再厉，不断的前进。\n\n第二段【?】内容。', unclear_count: 1 });
  if (sys.includes('英语作文')) return JSON.stringify({ title: '', text: 'Yesterday I go to the library.', unclear_count: 0 });
  if (sys.includes('学习笔记截图整理成排版整齐的 Markdown')) {
    const masked = String(user).includes('做了遮挡');
    return JSON.stringify({
      markdown: `# 渗透作用\n\n## 条件\n\n1. 半透膜\n2. 膜两侧溶液有==${masked ? '浓度差' : '浓度差'}==\n\n## 方向\n\n水分子：低浓度 → 高浓度\n\n| | 动物细胞 | 植物细胞 |\n|---|---|---|\n| 半透膜 | 细胞膜 | ==原生质层== |\n\n[图1]\n`,
      figures: [{ box: [60, 60, 700, 300], caption: '渗透装置' }],
    });
  }
  if (sys.includes('学习笔记截图里的文字')) return JSON.stringify({ text: '渗透作用\n半透膜两侧溶液有浓度差\n水分子从低浓度一侧向高浓度一侧扩散' });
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
    // 录题诊断故意慢一点，测试「不等诊断就保存，回来后自动补上」
    const sys0 = body.messages.find((m) => m.role === 'system')?.content || '';
    if (sys0.includes('outcome：') && process.env.MOCK_DIAG_DELAY) await new Promise((r) => setTimeout(r, Number(process.env.MOCK_DIAG_DELAY)));
    const usage = { prompt_tokens: Math.round(raw.length / 4), completion_tokens: text.length, prompt_cache_hit_tokens: 64, total_tokens: 0 };
    if (req.url.startsWith('/vision/') && !hasImageBody(body)) usage.completion_tokens = -1; // 标记：文字请求不该走 vision 平台
    const web = Array.isArray(body.tools) && body.tools.some((t) => t.type === 'deepseek_web_search');
    if (web && body.response_format) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end('{"error":{"message":"response_format not allowed with web tools"}}');
    }
    const ext = web
      ? {
          annotations: [{ type: 'url_citation', url_citation: { url: 'https://example.edu/pep-bio-1', title: '人教版必修1 第3章第2节 细胞器之间的分工合作', start_index: 0, end_index: 5 } }],
          server_tool_calls: [{ index: 0, calls: [{ index: 0, type: 'deepseek_web_search', kind: 'search', status: 'completed', sources: [{ type: 'url', url: 'https://example.edu/pep-bio-1', title: '人教版必修1 细胞器' }, { type: 'url', url: 'https://example.org/bio-notes', title: '高中生物笔记' }] }] }],
        }
      : {};
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text, ...ext } }], usage }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    const pieces = text.match(/[\s\S]{1,8}/g) || [];
    for (const p of pieces) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`);
      await new Promise((r) => setTimeout(r, 5));
    }
    if (web) res.write(`data: ${JSON.stringify({ choices: [{ delta: ext, finish_reason: 'stop' }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [], usage })}\n\n`);
    res.end('data: [DONE]\n\n');
  })
  .listen(PORT, '127.0.0.1', () => console.log(`mock LLM on http://127.0.0.1:${PORT}/v1`));
