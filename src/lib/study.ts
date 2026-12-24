import { db } from './db';
import { chat } from './llm';
import { ensureMistakeNote, placeOf, type KbEntry } from './kb';
import type { Mistake, Note } from './types';

export async function groupRows(kind: 'notes' | 'mistakes', ids: string[], name?: string) {
  const table = kind === 'notes' ? db.notes : db.mistakes;
  await db.transaction('rw', table, async () => {
    for (const id of ids) {
      const row = await table.get(id);
      if (!row || ('deletedAt' in row && row.deletedAt) || (name && row.studyGroup)) throw Error('记录已变动或已在组内，请先解除原组');
      const patch = { studyGroup: name, updatedAt: Date.now() };
      if (kind === 'notes') await db.notes.update(id, patch);
      else await db.mistakes.update(id, patch);
    }
  });
}
export async function combine(items: Mistake[] | KbEntry[], undo = false) {
  const preview = items
    .map((x) =>
      'note' in x && 'virtual' in x
        ? x.note.title + ' · ' + x.note.markdown.slice(0, 100)
        : x.stem.markdown.slice(0, 100) + ' · ' + x.status + ' · ' + (x.core?.text || ''),
    )
    .join('\n\n');
  const name = undo ? undefined : prompt('合并同类项 · 输入组名。保留每条原记录及复习进度，可选中后解除。\n' + preview)?.trim();
  if ((!undo && !name) || (undo && !confirm('解除所选关联？\n' + preview))) return;
  try {
    const ids: string[] = [];
    for (const x of items) ids.push('virtual' in x ? (x.virtual && x.m ? (await ensureMistakeNote(x.m)).id : x.note.id) : x.id);
    await groupRows('virtual' in items[0] ? 'notes' : 'mistakes', ids, name);
  } catch (e) {
    alert(String(e));
  }
}
export async function renameNotes(items: KbEntry[], manual = false) {
  try {
    const proposals: { e: KbEntry; title: string }[] = [];
    for (const e of items) {
      const n = e.note;
      const linked = e.m ? [e.m] : (await db.mistakes.bulkGet(n.fromMistakes || [])).filter((m) => m && !m.deletedAt);
      const context = {
        title: n.title,
        chapter: placeOf(n.subject, n.nodeId),
        body: n.markdown,
        linked: linked.map((m) => ({ stem: m!.stem, core: m!.core?.text })),
      };
      const suggested = manual
        ? n.title
        : (
            await chat({
              role: 'fast',
              purpose: '知识点标题',
              messages: [
                {
                  role: 'system',
                  content:
                    '根据全文、章节与错题只输出一个具体、可迁移的简短知识点名称，如二项分布的适用条件，勿重复题干或核心句，避免空泛词。',
                },
                { role: 'user', content: JSON.stringify(context) },
              ],
            })
          ).text.trim();
      const title = items.length === 1 ? prompt('编辑知识点标题（原：' + n.title + '）', suggested)?.trim() : suggested;
      if (title && title !== n.title) proposals.push({ e, title });
    }
    if (
      !proposals.length ||
      (items.length > 1 && !confirm('确认改名？\n' + proposals.map((p) => p.e.note.title + ' → ' + p.title).join('\n')))
    )
      return;
    await db.transaction('rw', db.notes, async () => {
      for (const { e, title } of proposals) {
        const n = e.virtual && e.m ? await ensureMistakeNote(e.m) : await db.notes.get(e.note.id);
        if (!n || n.title !== e.note.title) throw Error('标题已变动，请重试');
        await db.notes.update(n.id, { title, previousTitles: [...(n.previousTitles || []), n.title], updatedAt: Date.now() });
      }
    });
  } catch (e) {
    alert(String(e));
  }
}
