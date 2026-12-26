import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { imagesToSync, syncImages, getImageSync, fetchRemoteImage, resetRemoteImages } from '../src/lib/imageSync';
import { parentVariants, markVariantDone, requeueOriginal, spawnFromVariant, submitVariantWork } from '../src/lib/variantTodo';
import { retractSent } from '../src/lib/parent';
import { addDrafts, applyOutbox, claudeBrief, getDrafts, importFromRepo, kbFiles, OUTBOX_PATH, parseVariants, pullMirror, pushKb, sendDrafts } from '../src/lib/parent';
import { packSnapshot, buildSnapshot, syncData, SYNC_PATH } from '../src/lib/sync';
import { reviewKindFor } from '../src/lib/srs';
import { putRepoFiles } from '../src/lib/repo';
import type { Mistake, Note } from '../src/lib/types';
import { fakeGithub } from './fakeGithub';

const mk = (p: Partial<Mistake>): Mistake =>
  ({
    id: 'q1',
    subject: '数学',
    status: '待变式验证',
    createdAt: 1,
    updatedAt: 1,
    outcome: '错题',
    nodeIds: [],
    stem: { markdown: '等比数列 $a_n$ 前 $n$ 项和，求 $S_n$。' },
    images: { photos: ['p1'], figures: [] },
    reviews: [],
    variants: [],
    srs: { step: 0, nextReviewAt: 0, consecutiveCorrect: 0 },
    source: { kind: '作业', date: '2026-12-20' },
    answerKey: { status: '已录入', markdown: '$S_n=2^n-1$' },
    core: { text: '错位相减最后除以 1-q', status: '已确认' },
    reflection: { causeCodes: [], nextTime: '乘公比后对齐', at: 1 },
    ...p,
  }) as unknown as Mistake;
const mnote = (mid: string, md: string): Note => ({ id: 'mn_' + mid, mistakeId: mid, subject: '数学', category: '错题', title: '', markdown: md, status: '已修改', createdAt: 1, updatedAt: 1, images: [] });
const own: Note = { id: 'own1', subject: '数学', category: '方法与模型', title: '数列求和方法汇总', markdown: '裂项、错位相减、分组', status: '已修改', createdAt: 2, updatedAt: 2 };

const store = new Map<string, string>();
beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.kv.put({ key: 'tbSource', value: { repo: 'a/b', token: 'github_pat_x', shas: {} } });
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  resetRemoteImages();
});
afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('家长后台：给 Claude 的材料', () => {
  it('复制给 Claude：有出题要求、输出格式、每题 ID、她的笔记、同专题的 Notes；图片换成占位', () => {
    const m = mk({ nodeIds: ['ma.adv.seq.t05'] });
    const t = claudeBrief([m], [mnote('q1', '先**乘公比**\n\n![草稿](img:i9)\n\n[📷 原截图](#orig:i8)'), { ...own, nodeId: 'ma.adv.seq.t05' }], { perQ: 2, ask: '难一点' });
    expect(t).toContain('每道错题出 2 道变式');
    expect(t).toContain('家长的要求：难一点');
    expect(t).toContain('"format":"gaokao-variants"');
    expect(t).toContain('ID：`q1`');
    expect(t).toContain('先**乘公比**');
    expect(t).toContain('[图片]（草稿）');
    expect(t).not.toContain('img:i9');
    expect(t).not.toContain('原截图');
    expect(t).toContain('数列求和方法汇总');
    expect(t).toContain('核心一句话**：错位相减最后除以 1-q');
  });

  it('完整知识库：每科一个文件，全部错题（没写笔记的也有）+ 自己的 Notes；回收站里的不算', () => {
    const files = kbFiles([mk({}), mk({ id: 'q2', core: undefined }), mk({ id: 'q3', deletedAt: 5 }), mk({ id: 'c1', subject: '化学' })], [own], 'repo');
    expect(files.map((f) => f.name)).toEqual(['数学.md', '化学.md']);
    const math = files[0].text;
    expect(math).toContain('`q1`');
    expect(math).toContain('`q2`');
    expect(math).not.toContain('`q3`');
    expect(math).toContain('数列求和方法汇总');
    expect(math).toContain('2 道错题、1 篇');
  });

  it('认 Claude 的回答：```json 代码块；ID 对不上、缺答案的列出来', () => {
    const reply = '好的，题目如下：\n```json\n{"format":"gaokao-variants","items":[{"mistakeId":"q1","stem":"求 $S_n$","answer":"$3^n-1$","solution":"错位相减"},{"mistakeId":"zz","stem":"x","answer":"1"},{"mistakeId":"q1","stem":"只有题干"}]}\n```\n有问题再说。';
    const r = parseVariants(reply, new Set(['q1']));
    expect(r.ok).toHaveLength(1);
    expect(r.ok[0]).toMatchObject({ mistakeId: 'q1', stem: '求 $S_n$', answer: '$3^n-1$', source: 'Claude', checked: false });
    expect(r.bad).toHaveLength(2);
    // 直接贴一个数组也行
    expect(parseVariants('[{"mistakeId":"q1","stem":"a","answer":"b","options":["A. 1","B. 2"]}]', new Set(['q1'])).ok[0].options).toEqual(['1', '2']);
  });
});

describe('家长后台：仓库往返', () => {
  it('家长发题 → outbox；iPad 同步时加进那道错题，只加一次；学生删了也不会再加回来', async () => {
    const gh = fakeGithub();
    await db.mistakes.put(mk({ images: { photos: [], figures: ['f1'] } }));
    const [d] = await addDrafts([{ mistakeId: 'q1', stem: '新题', answer: '3', solution: '解', source: 'Claude', checked: false }]);
    expect(await sendDrafts([d], gh.f)).toBe(1);
    expect(JSON.parse(gh.text(OUTBOX_PATH)!).items[0]).toMatchObject({ mistakeId: 'q1', variant: { stem: '新题', source: 'Claude', pid: d.id } });
    expect((await getDrafts())[0].sentAt).toBeTruthy();
    expect(await sendDrafts(await getDrafts(), gh.f)).toBe(0); // 同一道（没改过）不重复发

    // 有配图的题原来走「同类题」；家长发来的题就用它出变式
    expect(reviewKindFor(await db.mistakes.get('q1') as Mistake)).toBe('同类题');
    expect(await applyOutbox(gh.f)).toBe(1);
    const m = (await db.mistakes.get('q1'))!;
    expect(m.variants.map((v) => v.stem)).toEqual(['新题']);
    expect(reviewKindFor(m)).toBe('变式');
    expect(await applyOutbox(gh.f)).toBe(0);
    await db.mistakes.update('q1', { variants: [] });
    expect(await applyOutbox(gh.f)).toBe(0);
  });

  it('家长的设备：不上传同步数据、不传图片、不收 outbox；拉取会换成仓库里的数据', async () => {
    const gh = fakeGithub();
    await db.mistakes.put(mk({}));
    gh.files.set(SYNC_PATH, packSnapshot(await buildSnapshot()));
    await db.mistakes.clear();
    await db.mistakes.put(mk({ id: 'local' }));
    store.set('deviceRole', 'parent');
    expect(await syncData({ force: true, fetchImpl: gh.f })).toBe('skipped');
    expect(await syncImages(gh.f)).toBe(0);
    expect(await applyOutbox(gh.f)).toBe(0);
    expect(gh.log.filter((x) => x.method !== 'GET')).toHaveLength(0);
    const r = await pullMirror(gh.f);
    expect(r.mistakes).toBe(1);
    expect((await db.mistakes.toArray()).map((m) => m.id)).toEqual(['q1']);
    // 草稿、token 不受拉取影响
    expect(((await db.kv.get('tbSource'))!.value as { token: string }).token).toBe('github_pat_x');
  });

  it('图片同步：错题和 Notes 用到的图一次提交传上去；家长设备按需下载', async () => {
    const gh = fakeGithub();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    await db.mistakes.put(mk({ images: { photos: ['p1'], figures: ['f1'] }, reviews: [{ workImage: 'w1' } as never] }));
    await db.notes.put({ ...mnote('q1', '![](img:n1)'), scratchImages: ['scratch'] });
    for (const id of ['p1', 'f1', 'n1', 'w1', 'scratch']) await db.images.put({ id, mistakeId: 'q1', blob: new Blob([png], { type: 'image/png' }), createdAt: 1 });
    expect(imagesToSync(await db.mistakes.toArray(), await db.notes.toArray()).sort()).toEqual(['f1', 'n1', 'p1', 'scratch']);
    expect(await syncImages(gh.f)).toBe(4);
    expect(gh.commits()).toBe(1);
    expect([...gh.files.keys()].sort()).toEqual(['sync/images/f1.png', 'sync/images/n1.png', 'sync/images/p1.png', 'sync/images/scratch.png']);
    expect((await getImageSync()).done.sort()).toEqual(['f1', 'n1', 'p1', 'scratch']);
    expect(await syncImages(gh.f)).toBe(0);

    await db.images.clear();
    const b = await fetchRemoteImage('f1', gh.f);
    expect(b?.type).toBe('image/png');
    expect((await db.images.get('f1'))?.mistakeId).toBe('_remote');
    expect(await fetchRemoteImage('nope', gh.f)).toBeUndefined();
  });

  it('知识库写进仓库 kb/，Claude 写到 parent/claude/ 的题一键导入，导过的不再导', async () => {
    const gh = fakeGithub();
    await db.mistakes.put(mk({}));
    await db.notes.put(own);
    expect(await pushKb(gh.f)).toBe(1);
    expect(gh.text('kb/数学.md')).toContain('数列求和方法汇总');
    expect(gh.text('kb/README.md')).toContain('parent/claude/');
    await putRepoFiles([{ path: 'parent/claude/1.json', bytes: new TextEncoder().encode(JSON.stringify({ format: 'gaokao-variants', items: [{ mistakeId: 'q1', stem: 'S', answer: 'A' }] })) }], 't', gh.f);
    expect(await importFromRepo(gh.f)).toMatchObject({ files: 1, added: 1 });
    expect(await importFromRepo(gh.f)).toMatchObject({ files: 0, added: 0 });
    expect((await getDrafts())[0]).toMatchObject({ stem: 'S', source: 'Claude' });
  });

  it('图片多的时候一次连着传几批；传图进度跟着同步数据给家长看；空设备不会把空数据传上去', async () => {
    const gh = fakeGithub();
    const ids = Array.from({ length: 45 }, (_, i) => 'p' + i);
    await db.mistakes.put(mk({ images: { photos: ids, figures: [] } }));
    for (const id of ids) await db.images.put({ id, mistakeId: 'q1', blob: new Blob([new Uint8Array([0xff, 0xd8, 1])], { type: 'image/jpeg' }), createdAt: 1 });
    expect(await syncImages(gh.f)).toBe(45);
    expect(gh.commits()).toBe(3); // 20 + 20 + 5
    expect((await getImageSync()).left).toBe(0);
    expect((await buildSnapshot()).kv.find((r) => r.key === 'imageSync')).toBeTruthy();

    await Promise.all([db.mistakes.clear(), db.notes.clear(), db.kv.delete('dataSync')]);
    const before = gh.commits();
    expect(await syncData({ force: true, fetchImpl: gh.f })).toBe('skipped');
    expect(gh.commits()).toBe(before);
  });

  it('家长改了再发 → iPad 上替换；家长删掉发过的 → iPad 上拿掉；学生主动做了记下来，做错原题进今天复习', async () => {
    const gh = fakeGithub();
    await db.mistakes.put(mk({ status: '巩固中', srs: { step: 2, nextReviewAt: Date.now() + 9e8, consecutiveCorrect: 1 } }));
    const [a, b] = await addDrafts([
      { mistakeId: 'q1', stem: '第一道', answer: '1', solution: '', source: 'Claude', checked: false },
      { mistakeId: 'q1', stem: '第二道', answer: '2', solution: '', source: 'DeepSeek', checked: true },
    ]);
    await sendDrafts([a, b], gh.f);
    await applyOutbox(gh.f);
    expect(parentVariants(await db.mistakes.toArray()).map((x) => x.v.stem)).toEqual(['第一道', '第二道']);

    // 学生在「变式待做」里做错了第一道
    await markVariantDone('q1', a.id, false);
    let m = (await db.mistakes.get('q1'))!;
    expect(m.variants[0]).toMatchObject({ doneCorrect: false });
    expect(m.srs.nextReviewAt).toBeLessThanOrEqual(Date.now());

    // 家长改了第一道（sentAt 清掉）再发：替换，要重新做
    await sendDrafts([{ ...a, stem: '第一道（改）', sentAt: undefined }], gh.f);
    expect(await applyOutbox(gh.f)).toBe(1);
    m = (await db.mistakes.get('q1'))!;
    expect(m.variants.map((v) => v.stem)).toEqual(['第一道（改）', '第二道']);
    expect(m.variants[0].doneAt).toBeUndefined();

    // 家长删掉发过的第二道
    await retractSent([b.id], gh.f);
    expect(await applyOutbox(gh.f)).toBe(1);
    expect((await db.mistakes.get('q1'))!.variants.map((v) => v.stem)).toEqual(['第一道（改）']);
    expect(await applyOutbox(gh.f)).toBe(0);
    // 删掉以后不会因为再发别的又回来
    const [c] = await addDrafts([{ mistakeId: 'q1', stem: '第三道', answer: '3', solution: '', source: 'Claude', checked: false }]);
    await sendDrafts([c], gh.f);
    await applyOutbox(gh.f);
    expect((await db.mistakes.get('q1'))!.variants.map((v) => v.stem)).toEqual(['第一道（改）', '第三道']);
  });

  it('变式配图：家长上传的图发题时传到仓库，iPad 收题时下载；原题的图直接用', async () => {
    const gh = fakeGithub();
    const jpg = new Uint8Array([0xff, 0xd8, 9, 9]);
    await db.mistakes.put(mk({ images: { photos: ['orig1'], figures: [] } }));
    await db.images.put({ id: 'pf1', mistakeId: '_parent', blob: new Blob([jpg], { type: 'image/jpeg' }), createdAt: 1 });
    const [d] = await addDrafts([{ mistakeId: 'q1', stem: '如图 [图1]、[图2]', answer: '1', solution: '', figures: ['pf1', 'orig1'], source: '家长', checked: false }]);
    await sendDrafts([d], gh.f);
    expect([...gh.files.keys()]).toContain('sync/images/pf1.jpg');
    expect([...gh.files.keys()]).not.toContain('sync/images/orig1.jpg');
    // iPad：没有 pf1，有原题的 orig1
    await db.images.clear();
    await db.images.put({ id: 'orig1', mistakeId: 'q1', blob: new Blob([jpg], { type: 'image/jpeg' }), createdAt: 1 });
    resetRemoteImages();
    await applyOutbox(gh.f);
    const v = (await db.mistakes.get('q1'))!.variants[0];
    expect(v.figures).toEqual(['pf1', 'orig1']);
    expect((await db.images.get('pf1'))?.mistakeId).toBe('_remote');
  });
});

describe('变式提示词：从根本出发', () => {
  it('DeepSeek 出题、复制给 Claude、仓库说明都要求换情境、换设问，禁止只改数字', async () => {
    const { generate } = await import('../src/prompts/variant');
    const { kbReadme } = await import('../src/lib/parent');
    for (const t of [generate('物理'), claudeBrief([mk({})], [], { perQ: 2, ask: '' }), kbReadme('x')]) {
      expect(t).toContain('情境要换');
      expect(t).toContain('禁止**只改数字');
    }
    expect(claudeBrief([mk({})], [], { perQ: 2, ask: '' })).toContain('几道之间情境也要互不相同');
  });
});

describe('变式做错了：和原题放一起 / 另记新错题', () => {
  it('交作答存在原题名下；另记新错题带上题目、答案、作答（图复制一份），原题不动；和原题放一起原题进今天复习', async () => {
    const gh = fakeGithub();
    await db.mistakes.put(mk({ status: '巩固中', nodeIds: ['n1'], srs: { step: 2, nextReviewAt: Date.now() + 9e8, consecutiveCorrect: 1 } }));
    const [d] = await addDrafts([{ mistakeId: 'q1', stem: '新情境的题', options: ['1', '2', '3', '4'], answer: 'C', solution: '因为…', source: 'Claude', checked: false }]);
    await sendDrafts([d], gh.f);
    await applyOutbox(gh.f);
    const work = await submitVariantWork('q1', d.id, [new Blob([new Uint8Array([1, 2])], { type: 'image/png' })], ['B']);
    expect((await db.images.get(work[0]))?.mistakeId).toBe('q1');
    await markVariantDone('q1', d.id, false, false);
    expect((await db.mistakes.get('q1'))!.srs.nextReviewAt).toBeGreaterThan(Date.now());

    const nid = (await spawnFromVariant('q1', d.id))!;
    const n = (await db.mistakes.get(nid))!;
    expect(n).toMatchObject({ status: '待复盘', subject: '数学', nodeIds: ['n1'], myChoice: ['B'], fromVariant: { mistakeId: 'q1', pid: d.id } });
    expect(n.stem).toEqual({ markdown: '新情境的题', options: ['1', '2', '3', '4'] });
    expect(n.answerKey).toMatchObject({ choice: ['C'], status: '已录入' });
    expect(n.images.mine).toBeTruthy();
    expect(n.images.mine).not.toBe(work[0]);
    expect((await db.images.get(n.images.mine!))?.mistakeId).toBe(nid);
    expect((await db.mistakes.get('q1'))!.variants[0].spawned).toBe(nid);
    expect(await spawnFromVariant('q1', d.id)).toBe(nid); // 不重复建

    await requeueOriginal('q1');
    expect((await db.mistakes.get('q1'))!.srs.nextReviewAt).toBeLessThanOrEqual(Date.now());
    // 作答图要传给家长后台看
    const { imagesToSync } = await import('../src/lib/imageSync');
    expect(imagesToSync(await db.mistakes.toArray(), [])).toContain(work[0]);
  });
});


import {previewRemote,removeRemote} from '../src/lib/remoteCleanup';

it('parent refresh keeps draft, owned and shared images but drops orphan downloads and blocks stale snapshots',async()=>{
  const gh=fakeGithub();
  await db.mistakes.put(mk({}));
  const snap=await buildSnapshot(300);
  gh.files.set(SYNC_PATH,packSnapshot(snap));
  store.set('deviceRole','parent');
  await db.kv.put({key:'parentDrafts',value:[{figures:['draft-photo']}]});
  for(const id of ['p1','draft-photo','gone-image','mine-image']){
    await db.images.add({id,mistakeId:id==='mine-image'?'_parent':'_remote',blob:new Blob([id]),createdAt:1});
  }
  expect((await pullMirror(gh.f)).cleared).toBe(1);
  expect((await db.images.toCollection().primaryKeys()).sort()).toEqual(['draft-photo','mine-image','p1']);
  gh.files.set(SYNC_PATH,packSnapshot({...snap,savedAt:200,mistakes:[]}));
  await expect(pullMirror(gh.f)).rejects.toThrow('较旧');
  expect(await db.mistakes.count()).toBe(1);
});

it('only cleans confirmed student removals on unchanged private head, retaining history and external references',async()=>{
  const ids=['removed-1','shared-2','request-3','draft-4','local-5','recycle-6'];
  await db.kv.put({key:'imageSync',value:{done:ids}});
  await db.images.add({id:ids[4],mistakeId:'q1',blob:new Blob(['photo']),createdAt:1});
  await db.mistakes.add(mk({deletedAt:1,images:{photos:[ids[5]],figures:[]}}));
  await db.notes.add({...own,markdown:'![](img:shared-2)'});
  const snap=await buildSnapshot(400);
  expect(snap.removedImages).toEqual([ids[0],ids[2],ids[3]]);
  const entries=[SYNC_PATH,'parent/chatgpt/requests/test.json',...ids.map(id=>'sync/images/'+id+'.jpg'),'sync/images/unknown.png'].map((path,i)=>({path,mode:'100644',type:'blob',size:42,sha:'file'+i}));
  let head='head1',privateRepo=true,truncated=false;
  const writes:{path:string;body:any}[]=[];
  const f:typeof fetch=async(input,init)=>{
    const path=String(input).split('/repos/a/b')[1];
    const json=Response.json;
    if(init?.body){
      writes.push({path,body:JSON.parse(String(init.body))});
      return json({sha:'new'+writes.length});
    }
    if(!path)return json({private:privateRepo,full_name:'a/b',default_branch:'main'});
    if(path==='/git/ref/heads/main')return json({object:{sha:head}});
    if(path==='/git/commits/'+head)return json({tree:{sha:'base'}});
    if(path==='/git/trees/base?recursive=1')return json({tree:entries,truncated});
    if(path==='/git/blobs/file0')return new Response(packSnapshot(snap) as BodyInit);
    if(path==='/git/blobs/file1')return new Response('sync/images/request-3.*');
    throw Error(path);
  };
  await expect(previewRemote(f)).rejects.toThrow('家长');
  store.set('deviceRole','parent');
  await db.kv.put({key:'parentState',value:{savedAt:400}});
  await db.kv.put({key:'parentDrafts',value:[{figures:['draft-4']}]});
  privateRepo=false;
  await expect(previewRemote(f)).rejects.toThrow('私有');
  privateRepo=true;truncated=true;
  await expect(previewRemote(f)).rejects.toThrow('不完整');
  truncated=false;
  const plan=await previewRemote(f);
  const path='sync/images/removed-1.jpg';
  expect(plan.files.map(x=>x.path)).toEqual([path]);
  await expect(removeRemote(plan,['sync/images/unknown.png'],f)).rejects.toThrow('不是');
  head='head2';
  await expect(removeRemote(plan,[path],f)).rejects.toThrow('变化');
  expect(writes).toHaveLength(0);
  await removeRemote(await previewRemote(f),[path],f);
  expect(writes[0].body).toEqual({base_tree:'base',tree:[{path,sha:null,mode:'100644',type:'blob'}]});
  expect(writes[1].body.parents).toEqual(['head2']);
  expect(writes[2].body.force).toBe(false);
});
