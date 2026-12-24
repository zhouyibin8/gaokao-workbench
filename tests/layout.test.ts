import 'fake-indexeddb/auto';
import { expect, it, vi, afterEach } from 'vitest';
import { db } from '../src/lib/db';
import { saveSettings } from '../src/lib/settings';
import { cachedLayout, cleanPage, renderLayout } from '../src/lib/pageLayout';
const page = { bookId: 'sample', pdf: 12, printed: 7, text: '这是合成的一段实验材料\n用于核对文字。\nA  B  C\nH2 + O2 = ?\n需核对�' };
const book = {
  id: 'sample',
  pages: 15,
  short: '必修1',
  book: '模拟课本',
  version: '模拟',
  subject: '生物' as const,
  chars: 40,
  importedAt: 1,
};
afterEach(() => vi.unstubAllGlobals());
it('only accepts safe line numbers and preserves all symbols and columns', () => {
  expect(renderLayout(page, [1])).toBe(page.text.replace('料\n用', '料用'));
  for (const bad of [[0], [2], [3], [4], [1, 1], ['1'], { text: '新增知识' }]) expect(() => renderLayout(page, bad)).toThrow();
  expect(renderLayout({ ...page, text: 'The first sample\ncontains water.' }, [1])).toBe('The first sample contains water.');
});
it('uses non-thinking Flash on request, retains original and cache after failed refresh, invalidates on import', async () => {
  await db.tbBooks.put(book);
  await db.tbPages.put(page);
  await saveSettings({ apiKey: 'mock', transport: 'direct', baseURL: 'https://example.invalid' });
  const f = vi.fn(async (_: string, o: RequestInit) => {
    const body = JSON.parse(String(o.body));
    expect(body).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'disabled' } });
    return Response.json({ choices: [{ message: { content: '[1]' } }] });
  });
  vi.stubGlobal('fetch', f);
  const result = await cleanPage(page, book);
  const saved = (await db.tbPages.get(['sample', 12]))!;
  expect(saved).toMatchObject(page);
  expect(await cleanPage(saved, book)).toBe(result);
  expect(f).toHaveBeenCalledTimes(1);
  f.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '[999]' } }] }));
  await expect(cleanPage(saved, book, true)).rejects.toThrow();
  expect(cachedLayout((await db.tbPages.get(['sample', 12]))!, book)).toBe(result);
  await db.tbBooks.put({ ...book, importedAt: 2 });
  expect(cachedLayout(saved, { ...book, importedAt: 2 })).toBeUndefined();
  await expect(cleanPage(saved, book, true)).rejects.toThrow('教材已更新');
});
