import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseCitations } from '../src/lib/citation';
import { db } from '../src/lib/db';
import { getTbSource, setTbSource, syncFromGitHub, listRemotePacks, bioExcerpts, chunkPage, claimOverlap, deleteBooks, findBioPage, importPack, markTerms, parseTextbookURL, queryTerms, searchTextbook, textbookExamples, textbookURL } from '../src/lib/textbook';
import { loadTbVocab, locLabel, pepLocs, tbInfo, toCSV } from '../src/lib/tbvocab';

// 测试用的自编文字（不是课本原文）
const P52 = '分泌蛋白\n分泌蛋白在核糖体上开始合成，随后进入内质网加工，再由囊泡运到高尔基体。高尔基体进一步加工后，囊泡把蛋白质运到细胞膜分泌出去。';
const P99 = '有氧呼吸\n线粒体是有氧呼吸的主要场所。';

function pack() {
  const manifest = {
    format: 'gaokao-textbook-pack',
    version: 1,
    books: [
      { id: 'bio-pep-b1', subject: '生物', version: '人教版', book: '必修1 分子与细胞', short: '必修1', pages: 3, chars: 300 },
      { id: 'en-pep-b1', subject: '英语', version: '人教版', book: '必修第一册', short: '必修1', pages: 1, chars: 200 },
      { id: 'en-fltrp-b1', subject: '英语', version: '外研版', book: '必修第一册', short: '必修1', pages: 1, chars: 200 },
    ],
  };
  const books = {
    'bio-pep-b1': { pages: [{ pdf: 61, printed: 52, text: P52 }, { pdf: 62, printed: 53, text: '细胞核是遗传信息库。' }, { pdf: 108, printed: 99, text: P99 }] },
    'en-pep-b1': { pages: [{ pdf: 20, printed: 11, text: 'Reading and Thinking\nMany teenagers face challenges in senior high school. They try to make the most of every opportunity they get.' }] },
    'en-fltrp-b1': { pages: [{ pdf: 30, printed: 22, text: 'It is a challenge for him. We should make full use of our time and make the most of the chance to learn.' }] },
  };
  const files: Record<string, Uint8Array> = { 'manifest.json': strToU8(JSON.stringify(manifest)) };
  for (const [id, d] of Object.entries(books)) files[`books/${id}.json`] = strToU8(JSON.stringify({ id, ...d }));
  return new Blob([zipSync(files)]);
}

describe('课本包', () => {
  beforeAll(async () => {
    await db.delete();
    await db.open();
    const r = await importPack(pack());
    expect(r).toEqual({ books: 3, pages: 5 });
  });

  it('拒绝不是课本包的 zip', async () => {
    await expect(importPack(new Blob([zipSync({ 'a.txt': strToU8('x') })]))).rejects.toThrow('课本包');
  });

  it('检索词去掉题目套话', () => {
    const t = queryTerms('下列有关分泌蛋白的叙述，正确的是');
    expect(t).toContain('分泌');
    expect(t).not.toContain('下列');
    expect(t).not.toContain('正确');
    expect(queryTerms('ATP 和 DNA')).toEqual(expect.arrayContaining(['atp', 'dna']));
  });

  it('长段落切块', () => {
    const cs = chunkPage({ bookId: 'x', pdf: 1, printed: 1, text: '甲。'.repeat(400) });
    expect(cs.length).toBeGreaterThan(2);
    expect(cs.every((c) => c.text.length <= 360)).toBe(true);
  });

  it('生物检索找到对的页', async () => {
    const hits = await searchTextbook('生物', '分泌蛋白经过内质网和高尔基体');
    expect(hits[0].chunk.printed).toBe(52);
    expect(hits[0].terms).toContain('高尔');
    const m = markTerms('经内质网加工', ['内质']);
    expect(m).toEqual([
      ['经', false],
      ['内质', true],
      ['网加工', false],
    ]);
  });

  it('诊断用的课本摘录带书页，没命中返回 null', async () => {
    const ex = await bioExcerpts('下列关于分泌蛋白合成与运输的叙述，正确的是');
    expect(ex!.text).toContain('【必修1 第52页】');
    expect(parseTextbookURL(ex!.sources[0].url)).toEqual({ bookId: 'bio-pep-b1', pdf: 61 });
    expect(await bioExcerpts('牛顿第二定律')).toBeNull();
  });

  it('按书页找页、核对原文', async () => {
    const f = await findBioPage('必修1', 52);
    expect(f!.page.pdf).toBe(61);
    expect(await findBioPage('必修1', 300)).toBeNull();
    expect(claimOverlap('分泌蛋白经内质网加工后运到高尔基体', P52)).toBeGreaterThanOrEqual(0.5);
    expect(claimOverlap('光合作用的暗反应需要光', P52)).toBeLessThan(0.3);
    expect(textbookURL('a', 3)).toBe('textbook:a#3');
  });

  it('英语课本原句：人教版优先、短语匹配', async () => {
    const ex = await textbookExamples(['challenge', 'challenges']);
    expect(ex[0].book.version).toBe('人教版');
    expect(ex[0].sentence).toBe('Many teenagers face challenges in senior high school.');
    const ph = await textbookExamples(['make the most of']);
    expect(ph.map((x) => x.book.id)).toEqual(['en-pep-b1', 'en-fltrp-b1']);
    expect(ph[1].sentence).toContain('make the most of the chance');
  });

  it('删除英语课本后索引同步', async () => {
    await deleteBooks(['en-fltrp-b1']);
    expect((await textbookExamples(['make the most of'])).length).toBe(1);
    expect(await db.tbPages.where('bookId').equals('en-fltrp-b1').count()).toBe(0);
  });
});

describe('出处到书页', () => {
  it('只写册和书页也算有效，并带上前面的句子', () => {
    const r = parseCitations('分泌蛋白经内质网加工【必修1 第52页】。线粒体是主要场所【必修1 p.99】；没写页【必修2】');
    expect(r[0]).toMatchObject({ kind: 'page', book: '必修1', page: 52, valid: true, claim: '分泌蛋白经内质网加工' });
    expect(r[1]).toMatchObject({ kind: 'page', page: 99, claim: '线粒体是主要场所' });
    expect(r[2]).toMatchObject({ valid: false });
  });
});

describe('课本词表', () => {
  it('数据完整：8 个版本、7 册，人教版每册都有词', async () => {
    const t = await loadTbVocab();
    expect(t.versions[0]).toBe('人教版');
    expect(t.versions.length).toBe(8);
    expect(t.books.length).toBe(7);
    for (const b of t.books) expect(t.bookCounts[`人教版 ${b}`]).toBeGreaterThan(200);
    expect(t.words.length).toBeGreaterThan(4000);
  });
  it('查词信息与位置', async () => {
    const t = await loadTbVocab();
    const i = await tbInfo('challenge', 'challenges');
    expect(i!.entry!.nv).toBeGreaterThanOrEqual(6);
    expect(pepLocs(t, i!.entry!)).toEqual(['必修1 U1']);
    expect(i!.rank).toBeGreaterThan(0);
    expect(locLabel(t, { v: 1, b: 0, u: 'W' })).toBe('外研 必修1 Welcome');
    const csv = toCSV(t, [i!.entry!]);
    expect(csv.startsWith('\ufeff单词/短语')).toBe(true);
    expect(csv).toContain('challenge,');
  });
});

describe('从私有 GitHub 仓库更新课本包', () => {
  const zip = pack();
  function fakeFetch(sha: string, status = 200) {
    const calls: { url: string; auth: string; accept: string }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>;
      calls.push({ url, auth: h.Authorization, accept: h.Accept });
      if (status !== 200) return new Response('{}', { status });
      if (url.endsWith('/contents/'))
        return new Response(JSON.stringify([{ name: '课本包-生物.zip', sha, size: 2048, type: 'file' }, { name: 'README.md', sha: 'r', size: 10, type: 'file' }]));
      return new Response(zip);
    }) as unknown as typeof fetch;
    return { f, calls };
  }

  it('没填 token 时报错', async () => {
    await expect(syncFromGitHub(undefined, { fetchImpl: fakeFetch('a').f })).rejects.toThrow('token');
  });

  it('下载导入、记住版本，没变化就不重复下载', async () => {
    await setTbSource({ token: 'github_pat_test' });
    const a = fakeFetch('sha1');
    const r = await syncFromGitHub(undefined, { fetchImpl: a.f });
    expect(r.imported).toEqual(['课本包-生物.zip']);
    expect(a.calls[0].url).toBe('https://api.github.com/repos/zhouyibin8/gaokao-textbooks/contents/');
    expect(a.calls[0].auth).toBe('Bearer github_pat_test');
    expect(a.calls[1].url).toContain(encodeURIComponent('课本包-生物.zip'));
    expect(a.calls[1].accept).toBe('application/vnd.github.raw');
    expect((await getTbSource()).shas['课本包-生物.zip']).toBe('sha1');
    const b = fakeFetch('sha1');
    expect((await syncFromGitHub(undefined, { fetchImpl: b.f })).upToDate).toEqual(['课本包-生物.zip']);
    expect(b.calls.length).toBe(1);
    expect((await listRemotePacks(await getTbSource(), fakeFetch('sha2').f))[0].outdated).toBe(true);
  });

  it('错误提示说人话', async () => {
    await expect(listRemotePacks(await getTbSource(), fakeFetch('x', 401).f)).rejects.toThrow('过期');
    await expect(listRemotePacks(await getTbSource(), fakeFetch('x', 404).f)).rejects.toThrow('找不到仓库');
    await expect(listRemotePacks({ ...(await getTbSource()), repo: 'bad repo' }, fakeFetch('x').f)).rejects.toThrow('用户名/仓库名');
  });

  it('备份不含 token', async () => {
    const { exportBackup } = await import('../src/lib/backup');
    const { blob } = await exportBackup();
    const { unzipSync, strFromU8 } = await import('fflate');
    const m = strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))['manifest.json']);
    expect(m).not.toContain('github_pat_test');
  });
});
