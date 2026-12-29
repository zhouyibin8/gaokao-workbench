import 'fake-indexeddb/auto';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { db } from '../src/lib/db';
import { newMistake } from '../src/lib/mistakes';
import { ensureMistakeNote, kbEntries } from '../src/lib/kb';
import { groupRows } from '../src/lib/study';
import { assignment, pack, receive, queueRequest } from '../src/lib/assignments';
import { getDrafts } from '../src/lib/parent';
import { readingText } from '../src/lib/reading';
import { candidates, release } from '../src/lib/originals';
import { exportBackup, importBackup } from '../src/lib/backup';
import { chat } from '../src/lib/llm';
import { checkSheet, explainSheetItem } from '../src/lib/ai';
import { saveSettings } from '../src/lib/settings';
import { tutorContext } from '../src/ui/Tutor';
import { origLink } from '../src/lib/noteTidy';
const sample = () => ({
  ...newMistake('数学'),
  id: 'q1',
  stem: { markdown: '有放回独立抽球', options: ['甲', '乙', '丙', '丁'] },
  myChoice: ['C'],
});
beforeEach(async () => {
  await Promise.all([db.kv.clear(), db.mistakes.clear(), db.notes.clear(), db.images.clear(), db.usage.clear()]);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
it('links and unlinks without SRS or review loss, rolls back partial writes', async () => {
  const a = sample(),
    b = { ...sample(), id: 'q2' };
  a.reviews.push({ at: 1, kind: '原题', correct: false });
  await db.mistakes.bulkPut([a, b]);
  await expect(groupRows('mistakes', ['q1', 'missing'], '同类')).rejects.toThrow();
  expect((await db.mistakes.get('q1'))?.studyGroup).toBeUndefined();
  await groupRows('mistakes', ['q1', 'q2'], '同类');
  expect(await db.mistakes.get('q1')).toMatchObject({ studyGroup: '同类', reviews: a.reviews, srs: a.srs });
  await groupRows('mistakes', ['q1', 'q2']);
  expect((await db.mistakes.get('q1'))?.studyGroup).toBeUndefined();
  const n = await ensureMistakeNote(a);
  await db.notes.update(n.id, { title: '二项分布', markdown: '注意独立性' });
  await db.notes.put({ ...n, id: 'own', mistakeId: undefined, updatedAt: 7 });
  await groupRows('notes', [n.id, 'own'], '概率');
  expect(kbEntries(await db.notes.toArray(), [a]).map((e) => e.note.studyGroup)).toEqual(['概率', '概率']);
  expect((await db.notes.get(n.id))?.title).toBe('二项分布');
});
it('requires a backup, rechecks references, restores raw originals from zip', async () => {
  const a = sample();
  a.images = { stem: 'stemimg', photos: ['cropped'], originals: ['originalimg'], figures: [] };
  await db.mistakes.put(a);
  for (const id of ['stemimg', 'cropped', 'originalimg'])
    await db.images.put({ id, mistakeId: a.id, createdAt: 1, blob: new Blob(['abc'], { type: 'image/jpeg' }) });
  const rows = await candidates();
  expect(rows.map((x) => x.id)).toEqual(['originalimg']);
  await expect(release(rows)).rejects.toThrow();
  const { blob } = await exportBackup();
  await db.kv.put({ key: 'addDraft', value: { image: 'originalimg' } });
  await expect(release(rows)).rejects.toThrow();
  await db.kv.delete('addDraft');
  await release(rows);
  expect(await db.images.count()).toBe(2);
  await importBackup(blob);
  expect(await db.images.count()).toBe(3);
});
it('protects masks and inline figures, removes only the selected original link', async () => {
  const n = await ensureMistakeNote(sample());
  await db.notes.update(n.id, {
    markdown: '==原文== ' + origLink('screenshota') + ' ![](img:figureb)',
    images: ['screenshota', 'figureb'],
  });
  await db.images.put({ id: 'screenshota', mistakeId: n.id, createdAt: 1, blob: new Blob(['test']) });
  await db.kv.put({key:'imageSync',value:{done:['screenshota']}});
  const rows = await candidates();
  expect(rows).toHaveLength(1);
  await db.notes.update(n.id, { masks: { screenshota: [{} as never] } });
  expect(await candidates()).toHaveLength(0);
  await db.notes.update(n.id, { masks: {} });
  await exportBackup();
  await release(rows);
  expect((await db.notes.get(n.id))?.markdown).toBe('==原文==  ![](img:figureb)');
});
it('keeps equations, columns and undecidable OCR intact', () => {
  const raw = '这是一段完整的课本文字，\n下 接正文。\nA  B  C\nx = y\nﬁne inter\u00ad\nnal �';
  expect(readingText(raw)).toBe('这是一段完整的课本文字，下接正文。\nA  B  C\nx = y\nfine internal �');
});
it('ties ChatGPT returns to the selected questions, deduplicates and never sends', async () => {
  const m = sample();
  await db.mistakes.put(m);
  const a = assignment([m], [], 1, '数学最多5');
  expect(a.prompt).toContain('超几何');
  expect(a.prompt).toContain('物理重在提取对象');
  expect(a.prompt).toContain('数学最多5');
  expect(a.prompt).not.toContain('原题是选择题就出选择题');
  expect(a.prompt).toContain('允许跳过');
  const { requestId } = await pack(a);
  expect((await pack(a)).requestId).toBe(requestId);
  await db.kv.put({ key: 'parentRequest:' + requestId, value: { ids: [m.id], ask: a.ask } });
  const item = { mistakeId: 'q1', stem: '独立重复三次', options: [], answer: '1/8', solution: '乘法原理', changed: '换情境' };
  const result = { requestId, format: 'gaokao-variants', items: [item, item] };
  await expect(receive(requestId, { ...result, items: [{ ...item, mistakeId: 'q2' }] })).rejects.toThrow();
  await expect(receive(requestId, { ...result, items: [{ ...item, options: 'not an array' }] })).rejects.toThrow();
  expect(await getDrafts()).toHaveLength(0);
  await expect(receive(requestId, { ...result, items: [{ ...item, stem: '处理出题请求 ' + requestId }] })).rejects.toThrow('内部指令');
  expect(await receive(requestId, result)).toBe(1);
  expect(await receive(requestId, result)).toBe(0);
  expect(await getDrafts()).toMatchObject([{ requestId, pick: false, checked: false }]);
  expect((await db.mistakes.get('q1'))?.variants).toHaveLength(0);
});
it('refuses public repository before sending any request data', async () => {
  vi.stubGlobal('localStorage', { getItem: () => 'parent' });
  await db.kv.put({ key: 'tbSource', value: { repo: 'test/public', token: 'mock' } });
  const f = vi.fn(async () => Response.json({ private: false }));
  vi.stubGlobal('fetch', f);
  await expect(queueRequest(await pack(assignment([sample()], [], 1, '')))).rejects.toThrow('私有');
  expect(f).toHaveBeenCalledTimes(1);
});
it('routes text and images separately, records reasoning and blocks Pro images', async () => {
  await saveSettings({ apiKey: 'mock', baseURL: 'https://example.invalid', transport: 'direct' });
  const bodies: any[] = [];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({
      choices: [{ message: { content: '模拟' } }],
      usage: { completion_tokens: 12, completion_tokens_details: { reasoning_tokens: 7 }, prompt_cache_hit_tokens: 2 },
    });
  });
  const common = { purpose: '深度讲解', stream: false };
  await chat({ ...common, role: 'tutor', messages: [{ role: 'user', content: tutorContext(sample()) + '焦点：丙' }] });
  const img = [{ role: 'user' as const, content: [{ type: 'image_url' as const, image_url: { url: 'data:image/png;base64,AA==' } }] }];
  await chat({ ...common, role: 'tutorVision', messages: img });
  const settings = await saveSettings({});
  await saveSettings({ models: { ...settings.models, tutor: 'deepseek-v4-pro' } });
  await expect(chat({ ...common, role: 'tutor', messages: img })).rejects.toThrow('Pro');
  expect(bodies.map((x) => x.model)).toEqual(['deepseek-flash', 'deepseek-flash']);
  expect(bodies[0].messages[0].content).toContain('甲');
  expect(bodies[0].messages[0].content).toContain('焦点：丙');
  expect(bodies[0].thinking.type).toBe('disabled');
  expect(bodies[1].thinking.type).toBe('enabled');
  expect(bodies[1].reasoning_effort).toBe('low');
  await chat({ ...common, role: 'sheet', messages: img });
  expect(bodies[2].model).toBe('deepseek-flash');
  expect(bodies[2].thinking.type).toBe('enabled');
  expect(bodies[2].reasoning_effort).toBe('low');
  expect(bodies[2].messages[0].content[0].image_url.detail).toBe('original');
  expect(await db.usage.toArray()).toMatchObject([{ role: 'tutor', reasoningTokens: 7, cacheHitTokens: 2 }, { role: 'tutorVision' }, { role: 'sheet' }]);
});


it('uses large caps only for full-page grading and its long follow-up', async () => {
  const initial = await saveSettings({ apiKey: 'mock', baseURL: 'https://example.invalid', transport: 'direct', roleProviders: {} });
  await saveSettings({ models: { ...initial.models, tutor: 'deepseek-flash', tutorVision: 'deepseek-flash', vision: 'deepseek-flash', sheet: 'deepseek-flash' } });
  const bodies: any[] = [];
  vi.stubGlobal('FileReader', class {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL() { this.result = 'data:image/jpeg;base64,AA=='; this.onload?.(); }
  });
  const question = { no: '1', box: [0, 0, 500, 500], figures: [], stem_markdown: '题干', options: ['A', 'B'], mine: 'A', answer: 'B', key_source: 'AI', verdict: '不确定', note: '需核对' };
  const replies = [
    { questions: [question] },
    '这个条件说明了随机试验之间的关系。',
    { explain: '先看独立性条件，再选择模型。', highlight: null },
  ];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ choices: [{ message: { content: JSON.stringify(replies[bodies.length - 1]) } }] });
  });
  const page = new Blob(['mock page'], { type: 'image/jpeg' });
  await checkSheet('物理', page);
  const q = { stem: '完整题干', options: ['A', 'B'], mine: 'A', answer: 'B', keySource: 'AI', note: '', figures: 0 };
  await explainSheetItem('物理', q, null, [{ q: '', a: '原解析' }], '为什么这里要判断独立性？');
  await explainSheetItem('物理', q, null);
  expect(bodies.map((x) => x.max_tokens)).toEqual([16000, 8000, 3400]);
  expect(bodies[0].messages[1].content[0].image_url.detail).toBe('original');
  expect(bodies.map((x) => x.model)).toEqual(['deepseek-flash', 'deepseek-flash', 'deepseek-flash']);
});

import { fakeGithub } from './fakeGithub';
it('queues once in private repo and imports reviewed candidates without publishing', async () => {
  const gh = fakeGithub();
  vi.stubGlobal('localStorage', { getItem: () => 'parent' });
  await db.kv.put({ key: 'tbSource', value: { repo: 'a/b', token: 'mock' } });
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    url.endsWith('/repos/a/b') ? Response.json({ private: true, full_name: 'a/b' }) : gh.f(url, init),
  );
  const m = sample();
  await db.mistakes.put(m);
  const p = await pack(assignment([m], [], 1, '建模'));
  await queueRequest(p);
  await queueRequest(p);
  const path = 'parent/chatgpt/requests/' + p.requestId + '.json';
  expect(gh.files.has(path)).toBe(true);
  expect(gh.log.filter((x) => x.method === 'PUT')).toHaveLength(1);
  const result = {
    format: 'gaokao-variants',
    requestId: p.requestId,
    items: [{ mistakeId: 'q1', stem: '情境', options: [], answer: '1', solution: '推导', changed: '建模' }],
  };
  gh.files.set(path.replace('requests', 'results'), new TextEncoder().encode(JSON.stringify(result)));
  expect(await receive(p.requestId)).toBe(1);
  expect(await receive(p.requestId)).toBe(0);
  await queueRequest(p);
  expect((await db.kv.get('parentRequest:' + p.requestId))?.value).toMatchObject({ state: '已导入' });
  expect(gh.files.has('parent/outbox.json')).toBe(false);
});

import { localDay, sourceLabel } from '../src/lib/variantDisplay';
import { draftToVariant } from '../src/lib/parent';
it('uses local calendar boundaries across year end', () => {
  const midnight = new Date(2027, 0, 1).getTime();
  expect(localDay(midnight - 1)).toBe('2026-12-31');
  expect(localDay(midnight)).toBe('2027-01-01');
});
it('keeps request metadata private and historical source unchanged', () => {
  const v = draftToVariant({
    id: 'd',
    mistakeId: 'q1',
    source: 'Claude',
    checked: true,
    stem: '原题',
    answer: 'A',
    solution: '过程',
    createdAt: 2,
    requestId: 'secret',
    ask: '内部要求',
  });
  expect(sourceLabel(v.source!)).toBe('历史外部出题');
  expect(v.source).toBe('Claude');
  expect(JSON.stringify(v)).not.toMatch(/secret|内部要求/);
  expect(assignment([sample()], [], 1, '').prompt).toContain('简体中文');
});

import { answerOrigin, readKey, overlaps } from '../src/lib/entryAnswers';
it('identifies overlapping regions and accepts missing or separate responses', () => {
  expect(overlaps([0, 0, 1000, 1000], [0, 700, 400, 800])).toBe(true);
  expect(overlaps([0, 0, 900, 600], [0, 600, 900, 800])).toBe(false);
  expect(overlaps(undefined, [0, 0, 900, 600])).toBe(false);
  expect(answerOrigin(sample().answerKey)).toBe('暂缺');
});
it('preserves a historical answer and marks new photo evidence unverified', () => {
  const old = { status: '已录入' as const, choice: ['A'], markdown: '旧过程' };
  expect(answerOrigin(old)).toContain('未知');
  const k = readKey(old, { answer: 'B', markdown: '新过程' }, 4);
  expect(k.choice).toEqual(['A']);
  expect(k.markdown).toContain('旧过程');
  expect(k.markdown).toContain('新过程');
  expect(k.confirmed).toBe(false);
  expect(answerOrigin({ ...k, origin: 'AI 推算' })).toContain('未核对');
});
it('carries both original choice and complete work with confirmed key to tutoring and parent material', () => {
  const m = {
    ...sample(),
    myAnswerText: '我的推导',
    answerKey: { ...readKey(sample().answerKey, { answer: 'A', markdown: '标准推导' }, 4), confirmed: true },
  };
  for (const s of [tutorContext(m), assignment([m], [], 1, '').questions[0].material]) {
    for (const value of ['C', '我的推导', '标准推导', '已核对', '照片转写']) expect(s).toContain(value);
  }
});

it('builds one group for any selected source combination, and separate groups on request', () => {
  const a = sample(), b = { ...sample(), id: 'q2' };
  const n1 = { id: 'n1', subject: '数学' as const, title: '条件', category: '方法与模型', markdown: '独立性', status: '已修改' as const, createdAt: 1, updatedAt: 1 };
  const n2 = { ...n1, id: 'n2', title: '模型' };
  for (const [mistakes, notes] of [[[a,b],[]], [[a],[n1]], [[],[n1,n2]], [[],[n1]], [[a],[]]] as const) {
    const request = assignment([...mistakes], [], 2, '', [...notes], true);
    expect(request.groups).toHaveLength(1);
    expect(request.groups?.[0].quantity).toBe(1);
    expect(request.groups?.[0].sources).toEqual([
      ...mistakes.map(m => ({ kind: 'mistake', id: m.id })),
      ...notes.map(n => ({ kind: 'note', id: n.id })),
    ]);
  }
  const request = assignment([a], [], 2, '', [n1,n2], false);
  expect(request.groups?.map(g => g.sources.length)).toEqual([1,1,1]);
  expect(assignment([a], [], 1, '').version).toBe(1);
});

it('rejects spoofed group members, versions, and excess questions, then imports only one unchecked draft', async () => {
  const a = sample();
  const n = { id: 'n1', subject: '数学' as const, title: '模型', category: '方法与模型', markdown: '独立性', status: '已修改' as const, createdAt: 1, updatedAt: 1 };
  await db.mistakes.add(a);
  await db.notes.add(n);
  const p = await pack(assignment([a], [], 1, '', [n], true));
  await db.kv.put({ key: 'parentRequest:' + p.requestId, value: { version: 2, ids: [a.id], noteIds: [n.id], groups: p.groups, ask: '' } });
  const item = { groupId: 'g1', sources: p.groups![0].sources, stem: '组合题', options: ['甲', '乙'], answer: 'B', solution: '说明', changed: '同时核对条件和模型' };
  const result = { format: 'gaokao-variants', version: 2, requestId: p.requestId, items: [item] };
  await expect(receive(p.requestId, { ...result, version: 1 })).rejects.toThrow('协议');
  await expect(receive(p.requestId, { ...result, items: [{ ...item, sources: item.sources.slice(0,1) }] })).rejects.toThrow('来源');
  await expect(receive(p.requestId, { ...result, items: [item, { ...item, stem: '额外题' }] })).rejects.toThrow('题量');
  expect(await receive(p.requestId, result)).toBe(1);
  expect(await receive(p.requestId, result)).toBe(0);
  expect(await getDrafts()).toMatchObject([{ groupId: 'g1', sources: [{ id: a.id }, { id: n.id }], pick: false, checked: false }]);
  expect((await db.mistakes.get(a.id))?.variants.length).toBe(0);
});

it('does not retry failed or timed-out tutor requests, or save truncated output', async () => {
  await saveSettings({ apiKey: 'mock' });
  const opts = { role: 'tutor' as const, purpose: '追问', messages: [], maxTokens: 100 };
  const pending = vi.fn(async (_: string, init: RequestInit) => new Promise<Response>((_, reject) => {
    const signal = init.signal!;
    const cancel = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  }));
  vi.stubGlobal('fetch', pending);
  await expect(chat({ ...opts, timeoutMs: 5 })).rejects.toMatchObject({ kind: 'timeout' });
  const controller = new AbortController();
  controller.abort();
  await expect(chat({ ...opts, signal: controller.signal })).rejects.toMatchObject({ kind: 'abort' });
  expect(pending).toHaveBeenCalledTimes(2);
  const failed = vi.fn(async () => Response.json({}, { status: 503 }));
  vi.stubGlobal('fetch', failed);
  await expect(chat(opts)).rejects.toMatchObject({ kind: 'http' });
  expect(failed).toHaveBeenCalledTimes(1);
  vi.stubGlobal('fetch', async () => Response.json({ choices: [{ message: { content: '部分内容' }, finish_reason: 'length' }] }));
  await expect(chat(opts)).rejects.toThrow('字数上限');
});

it('keeps removed capture references out of a newer mirror built by a stale device', async () => {
  const { buildSnapshot, protectRemovedCaptures } = await import('../src/lib/sync');
  const { removeUnusedEntryCaptures, CAPTURE_TOMBSTONES } = await import('../src/lib/originals');
  const m = sample();
  m.images = { photos: ['capture'], originals: ['raw'], stem: 'capture', figures: ['diagram'], mine: 'work' };
  await db.mistakes.put(m);
  for (const id of ['capture', 'raw', 'diagram', 'work'])
    await db.images.put({ id, mistakeId: m.id, createdAt: 1, blob: new Blob([id]) });
  const stale = await buildSnapshot();
  await db.mistakes.update(m.id, { images: { photos: [], figures: ['diagram'], mine: 'work' } });
  await removeUnusedEntryCaptures(m.id, ['capture', 'raw', 'diagram', 'work']);
  expect((await db.kv.get(CAPTURE_TOMBSTONES))?.value).toEqual(['capture', 'raw']);
  const safe = await protectRemovedCaptures(stale);
  expect(safe.mistakes[0].images).toEqual({ photos: [], originals: [], figures: ['diagram'], mine: 'work', stem: undefined });
  expect(await db.images.count()).toBe(2);
});

it('removes only a finished variant attachment after backup and rolls back shared references', async () => {
  const { removeVariantWorkImage } = await import('../src/lib/originals');
  const { LAST_BACKUP_KEY } = await import('../src/lib/backup');
  const m = sample();
  m.variants = [{ pid: 'practice', stem: '练习', answer: 'A', solution: '解析', changed: '',
    verified: true, createdAt: 1, doneAt: 2, doneCorrect: false, source: '家长', work: ['variant-own', 'variant-shared'] }];
  await db.mistakes.put(m);
  for (const id of m.variants[0].work!) await db.images.put({ id, mistakeId: m.id, blob: new Blob([id]), createdAt: 1 });
  await expect(removeVariantWorkImage('variant-own')).rejects.toThrow('备份');
  await db.kv.put({ key: LAST_BACKUP_KEY, value: 2 });
  await db.kv.put({ key: 'shared-reference', value: ['variant-shared'] });
  await expect(removeVariantWorkImage('variant-shared')).rejects.toThrow('其他记录');
  expect((await db.mistakes.get(m.id))?.variants[0].work).toEqual(['variant-own', 'variant-shared']);
  await removeVariantWorkImage('variant-own');
  expect((await db.mistakes.get(m.id))?.variants[0]).toMatchObject({ doneAt: 2, doneCorrect: false, work: ['variant-shared'] });
  expect(await db.images.get('variant-own')).toBeUndefined();
  expect(await db.images.get('variant-shared')).toBeDefined();
});

it('detaches only selected records and restores an explicit backup without stale local removal markers', async () => {
  const { detachAndRemoveImage, inspectImageUsage } = await import('../src/lib/originals');
  const { buildSnapshot, protectRemovedCaptures } = await import('../src/lib/sync');
  const { IMAGE_DETACHMENTS_KEY } = await import('../src/lib/imageLinks');
  const m = sample();
  m.images.figures = ['photo-shared-test', 'photo-next-test'];
  m.stem.markdown = '题面 [图1] [图2]';
  await db.mistakes.put(m);
  const note = await ensureMistakeNote(m);
  await db.notes.update(note.id, { markdown: '说明\n![图](img:photo-shared-test)', images: ['photo-shared-test'],
    imageText: { 'photo-shared-test': '保留文字' } });
  for (const id of m.images.figures)
    await db.images.put({ id, mistakeId: m.id, blob: new Blob([id]), createdAt: 1 });
  const stale = await buildSnapshot();
  const { blob } = await exportBackup();
  const uses = await inspectImageUsage('photo-shared-test');
  const q = uses.find(use => use.detachment?.kind === 'mistake')!.detachment!;
  const n = uses.find(use => use.detachment?.kind === 'note')!.detachment!;
  expect(await detachAndRemoveImage(q.id, [q], uses)).toBe(false);
  expect(await db.images.get(q.id)).toBeDefined();
  const guarded = await protectRemovedCaptures(stale);
  expect(guarded.mistakes[0].stem.markdown).toContain('（配图已移除） [图1]');
  expect(guarded.notes[0].images).toEqual([q.id]);
  await expect(detachAndRemoveImage(n.id, [n], uses)).rejects.toThrow('引用已变化');
  expect(await detachAndRemoveImage(n.id, [n])).toBe(true);
  expect((await db.notes.get(note.id))?.markdown).toContain('保留文字');
  expect(await db.images.get(n.id)).toBeUndefined();
  await importBackup(blob);
  expect(await db.images.get(q.id)).toBeDefined();
  expect(await db.kv.get(IMAGE_DETACHMENTS_KEY)).toBeUndefined();
  expect((await db.mistakes.get(m.id))?.images.figures).toEqual([q.id, 'photo-next-test']);
});

it('detaches only the selected essay draft photo and keeps grading and shared drafts intact', async () => {
  const { detachAndRemoveImage, inspectImageUsage } = await import('../src/lib/originals');
  const { LAST_BACKUP_KEY } = await import('../src/lib/backup');
  const { buildSnapshot, protectRemovedCaptures } = await import('../src/lib/sync');
  const draft = { title: '合成作文', transcript: '作文文字', confirmed: true, images: ['essay-shared-photo'], grade: { total: 13 }, createdAt: 1 };
  await db.essays.put({ id: 'mock-essay', promptId: 'mock-prompt', subject: '英语', task: '应用文', createdAt: 1, updatedAt: 1,
    drafts: [{ ...draft, version: 1 }, { ...draft, version: 2 }] } as never);
  await db.images.put({ id: 'essay-shared-photo', mistakeId: 'mock-essay', blob: new Blob(['mock']), createdAt: 1 });
  await db.kv.put({ key: LAST_BACKUP_KEY, value: 2 });
  const stale = await buildSnapshot();
  const uses = await inspectImageUsage('essay-shared-photo');
  const first = uses.find(u => u.detachment?.draftVersion === 1)!.detachment!;
  expect(await detachAndRemoveImage(first.id, [first], uses)).toBe(false);
  expect(await db.images.get(first.id)).toBeDefined();
  const restored = (await protectRemovedCaptures(stale)).essays.find(e => e.id === 'mock-essay')!;
  expect(restored.drafts[0]).toMatchObject({ images: [], transcript: draft.transcript, grade: draft.grade });
  expect(restored.drafts[1].images).toEqual([first.id]);
});

it('exports student-marked confusion in both assignment formats without inferring unmarked scopes', () => {
  const m = { ...sample(), understanding: { '选项 A': '懂', '选项 B': '不懂', '选项 D': '不确定' } } as const;
  for (const request of [assignment([m], [], 1, ''), assignment([m], [], 1, '', [], true)]) {
    expect(request.questions[0].material).toContain('选项 A（懂）、选项 B（不懂）、选项 D（不确定）');
    expect(request.questions[0].material).not.toContain('选项 C（');
    expect(request.prompt).toContain('未标记的部分掌握情况未知');
  }
});

it('keeps first assignments separate from scheduled reviews regardless of source availability', async () => {
  const { isDueVariantReview, isNewVariant } = await import('../src/lib/noteVariants');
  const rows = [{}, { doneAt: 1, nextReviewAt: 8 }, { doneAt: 2, nextReviewAt: 12 }, { doneAt: 3 }];
  expect(rows.filter(isNewVariant)).toEqual([{}]);
  expect(rows.filter(v => isDueVariantReview(v, 8))).toEqual([{ doneAt: 1, nextReviewAt: 8 }]);
  expect(isDueVariantReview({ nextReviewAt: 1 }, 8)).toBe(false);
});

it('turns in a transcribed written practice without requiring its photo', async () => {
  const { removeVariantWorkImage } = await import('../src/lib/originals');
  const { NOTE_VARIANTS_KEY, getNoteVariants } = await import('../src/lib/noteVariants');
  const { prepareVariantEntry } = await import('../src/lib/variantTodo');
  const photo = 'mock-variant-ocr-photo';
  const base = { pid: 'typed-variant', groupId: 'g', subject: '数学', sources: [], stem: '测试题', answer: '标准答案',
    solution: '解析', source: 'ChatGPT', verified: true, createdAt: 1 };
  const workText = '学生实际作答 $x=2$';
  await db.kv.put({ key: NOTE_VARIANTS_KEY, value: [{ ...base, submission: { choice: [], work: photo, workText } }] });
  await db.images.put({ id: photo, mistakeId: 'source-practice-typed-variant', blob: new Blob(['mock']), createdAt: 1 });
  await removeVariantWorkImage(photo, true);
  expect(await db.images.get(photo)).toBeUndefined();
  expect((await getNoteVariants())[0].submission).toEqual({ choice: [], work: undefined, moreWork: undefined, workText });
  await db.kv.put({ key: NOTE_VARIANTS_KEY, value: [{ ...base, doneAt: 2, doneCorrect: false, workText }] });
  expect((await prepareVariantEntry('typed-variant'))?.myAnswerText).toBe(workText);
});

it('starts optional consolidation or light archive without inventing mastery, reflection, or correction', async () => {
  const { withoutReflection } = await import('../src/lib/reflection');
  const { DEFAULT_SETTINGS } = await import('../src/lib/settings');
  const { dayStart } = await import('../src/lib/srs');
  const now = new Date(2026, 11, 25, 10).getTime();
  const batch = Array.from({ length: 34 }, (_, i) => ({ ...newMistake(i < 12 ? '化学' : '生物'),
    stem: { markdown: '合成题' }, track: i < 12 ? '解题' as const : '背诵' as const }));
  const saved = batch.map(m => withoutReflection(m, DEFAULT_SETTINGS, now));
  expect(saved.every(m => m.status === '巩固中' && !m.reflection && !m.core && !m.corrected)).toBe(true);
  expect(saved[0].srs.nextReviewAt).toBe(dayStart(now, 5));
  expect(saved[33].srs.nextReviewAt).toBe(dayStart(now, 3));
  const english = newMistake('英语');
  expect(withoutReflection(english, DEFAULT_SETTINGS, now)).toMatchObject({ status: '巩固中', srs: { nextReviewAt: Number.MAX_SAFE_INTEGER } });
  expect(withoutReflection({ ...english, inReview: true }, DEFAULT_SETTINGS, now).srs.nextReviewAt).toBe(dayStart(now, 3));
  const snap = await (await import('../src/lib/sync')).buildSnapshot();
  snap.mistakes = saved;
  const unpacked = (await import('../src/lib/sync')).unpackSnapshot((await import('../src/lib/sync')).packSnapshot(snap));
  expect(unpacked.mistakes).toEqual(saved);
  expect(assignment([saved[0]], [], 1, '').questions[0].material).not.toContain('**核心一句话**');
});

it('uses weekend reminders without shifting actual due dates or excluding overdue assignments', async () => {
  const { mistakeDue, showMistakeReminder } = await import('../src/lib/reviewPreferences');
  const { DEFAULT_SETTINGS, resolveTrackIntervals } = await import('../src/lib/settings');
  const { dayStart } = await import('../src/lib/srs');
  const monday = new Date(2026, 11, 28, 12).getTime();
  const saturday = new Date(2026, 11, 26, 12).getTime();
  expect(showMistakeReminder('周末', monday)).toBe(false);
  expect(showMistakeReminder('周末', saturday)).toBe(true);
  expect(showMistakeReminder('每天', monday)).toBe(true);
  expect(showMistakeReminder('关闭', saturday)).toBe(false);
  expect(resolveTrackIntervals({ 解题: [3, 8, 21, 45, 90], 背诵: [2, 8] })).toEqual({ 解题: [5, 12, 30, 60, 90], 背诵: [2, 8] });
  expect(resolveTrackIntervals({ 解题: [3, 8, 21, 45, 90] }, { 解题: true }).解题).toEqual([3, 8, 21, 45, 90]);
  const due = { ...sample(), status: '巩固中' as const, createdAt: dayStart(monday, -20),
    srs: { step: 1, consecutiveCorrect: 1, nextReviewAt: dayStart(monday, -1) } };
  const future = { ...due, id: 'future', srs: { ...due.srs, nextReviewAt: dayStart(monday, 1) } };
  expect(mistakeDue(due, DEFAULT_SETTINGS, monday)).toBe(true);
  expect(mistakeDue(future, DEFAULT_SETTINGS, monday)).toBe(false);
  expect(mistakeDue({ ...due, subject: '英语' }, DEFAULT_SETTINGS, monday)).toBe(false);
  const note = { id: 'note', title: '迁移条件', subject: '数学', markdown: '检验模型', updatedAt: 1 } as const;
  const request = assignment([due, future], [], 1, '', [note as never], true, new Set([due.id]));
  expect(request.questions[0].material).toContain('此错题已到期');
  expect(request.questions[1].material).not.toContain('此错题已到期');
  expect(request.questions[2].material).toContain('检验模型');
});
