/**
 * 单词本（SPEC 6.2）：查词、按时间 / 课标级别 / 话题分组、打印 A4 词表（可隐藏中文做默写版）。
 */
import { useEffect, useState } from 'react';
import { loadTbVocab, pepLocs, type TbVocab } from '../lib/tbvocab';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { classifyTopics, dueVocab, FORM_LABELS, rareSenseOf } from '../lib/dict';
import { explainError } from '../lib/llm';
import { useLive } from '../lib/mistakes';
import { useSettings } from '../lib/settings';
import type { VocabEntry, VocabLevel } from '../lib/types';
import { DictSheet, LookupArea } from '../ui/Lookup';

type Group = '时间' | '级别' | '话题' | '人教课本';
const LEVELS: VocabLevel[] = ['初中', '必修', '选必', '课标外'];
const LEVEL_TONE: Record<VocabLevel, string> = { 初中: 'lv-junior', 必修: 'lv-required', 选必: 'lv-elective', 课标外: 'lv-out' };

function weekLabel(t: number): string {
  const d = new Date(t);
  const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return `${mon.getMonth() + 1} 月 ${mon.getDate()} 日那一周`;
}

export default function VocabPage({ go }: { go: (r: string) => void }) {
  const all = useLive(() => db.vocab.toArray(), []);
  const s = useSettings();
  const [group, setGroup] = useState<Group>('时间');
  const [q, setQ] = useState('');
  const [rareOnly, setRareOnly] = useState(false);
  const [lookupWord, setLookupWord] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [printZh, setPrintZh] = useState(true);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [tb, setTb] = useState<TbVocab | null>(null);
  useEffect(() => {
    if (group === '人教课本' && !tb) loadTbVocab().then(setTb, () => setErr('课本词表加载失败'));
  }, [group, tb]);
  if (!all || !s) return <p className="muted">加载中…</p>;

  const now = Date.now();
  const { queue } = dueVocab(all, now, s.dailyVocabCap ?? 30);
  const shown = all
    .filter((e) => !rareOnly || !!rareSenseOf(e))
    .filter((e) => !q.trim() || e.lemma.includes(q.trim().toLowerCase()) || e.card.senses.some((x) => x.zh.includes(q.trim())))
    .sort((a, b) => b.addedAt - a.addedAt);
  const groups = new Map<string, VocabEntry[]>();
  const tbKey = (e: VocabEntry) => {
    if (!tb) return '加载中…';
    const w = tb.byWord.get(e.lemma) || tb.byWord.get(e.card.word.toLowerCase());
    if (!w) return '不在高中课本单词表';
    return pepLocs(tb, w)[0] ? `人教版 ${pepLocs(tb, w)[0]}` : '只在其他版本单词表';
  };
  const keyOf = (e: VocabEntry) => (group === '时间' ? weekLabel(e.addedAt) : group === '级别' ? e.level : group === '人教课本' ? tbKey(e) : e.topic || '未归类');
  const order = group === '级别' ? LEVELS : null;
  // 人教课本分组按册、单元排
  const tbRank = (k: string) => {
    const m = /人教版 (\S+?)(?: U(\d+)| Welcome)?$/.exec(k);
    if (!m || !tb) return 1e6 + (k.startsWith('只在') ? 0 : 1);
    return tb.books.indexOf(m[1]) * 100 + (m[2] ? Number(m[2]) : k.endsWith('Welcome') ? 0 : 99);
  };
  for (const e of shown) {
    const k = keyOf(e);
    groups.set(k, [...(groups.get(k) || []), e]);
  }
  const keys = [...groups.keys()].sort((a, b) => (order ? order.indexOf(a as VocabLevel) - order.indexOf(b as VocabLevel) : group === '人教课本' ? tbRank(a) - tbRank(b) : 0));
  const untopiced = all.filter((e) => !e.topic).length;
  const cur = open ? all.find((e) => e.lemma === open) : undefined;

  return (
    <div className="page">
      <div className="row wrap no-print" style={{ justifyContent: 'space-between' }}>
        <h1>单词本</h1>
        <button className="primary" disabled={!queue.length} onClick={() => go('vocab-review')}>
          {queue.length ? `开始复习（${queue.length} 个）` : '今天没有要复习的词'}
        </button>
      </div>

      <Card className="no-print">
        <form
          className="row wrap"
          onSubmit={(e) => {
            e.preventDefault();
            if (lookupWord.trim()) setOpen(`?${lookupWord.trim()}`);
          }}
        >
          <input value={lookupWord} onChange={(e) => setLookupWord(e.target.value)} placeholder="输入单词或短语查词" style={{ flex: 1, minWidth: 200 }} autoCapitalize="off" autoCorrect="off" />
          <button type="submit" disabled={!lookupWord.trim()}>
            查词
          </button>
          <button type="button" className="primary" onClick={() => go('vocab-photo')}>
            📷 拍照选生词
          </button>
        </form>
        <p className="muted small" style={{ marginBottom: 0 }}>
          英语错题、英语作文里的单词可以直接点；长按拖选几个词可以查短语。查到的词点「加入单词本」，会连原句一起存下来。拍了一篇阅读、一页课本或试卷？点「📷 拍照选生词」，在照片转出来的文字里点不认识的词，一次加进来。
        </p>
      </Card>

      <div className="row wrap no-print" style={{ margin: '12px 0' }}>
        <div className="seg">
          {(['时间', '级别', '话题', '人教课本'] as Group[]).map((g) => (
            <button key={g} className={group === g ? 'on' : ''} onClick={() => setGroup(g)}>
              按{g}
            </button>
          ))}
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="在单词本里搜" style={{ width: 180 }} />
        <label className="row small">
          <input type="checkbox" checked={rareOnly} onChange={(e) => setRareOnly(e.target.checked)} /> 只看熟词生义（{all.filter((e) => rareSenseOf(e)).length}）
        </label>
        {group === '话题' && untopiced > 0 && (
          <button
            disabled={!!busy}
            onClick={async () => {
              setBusy('归类中…');
              setErr('');
              try {
                await classifyTopics(all);
              } catch (e) {
                setErr(explainError(e));
              } finally {
                setBusy('');
              }
            }}
          >
            {busy || `AI 归类话题（${untopiced} 个未归类）`}
          </button>
        )}
        <span style={{ flex: 1 }} />
        <label className="check">
          <input type="checkbox" checked={!printZh} onChange={(e) => setPrintZh(!e.target.checked)} />
          默写版（隐藏中文）
        </label>
        <button onClick={() => window.print()} disabled={!all.length}>
          🖨 打印词表
        </button>
      </div>
      {err && <p className="err">{err}</p>}

      {!all.length && <p className="muted">单词本还是空的。</p>}
      <div className={`vocab-print ${printZh ? '' : 'hide-zh'}`}>
        <h2 className="print-only">单词本 · {new Date().toLocaleDateString()}{printZh ? '' : '（默写版）'}</h2>
        {keys.map((k) => (
          <section key={k} className="vgroup">
            <h3>
              {k} <span className="muted small">{groups.get(k)!.length} 个</span>
            </h3>
            <table className="vtable">
              <tbody>
                {groups.get(k)!.map((e) => (
                  <tr key={e.lemma} onClick={() => setOpen(e.lemma)}>
                    <td className="vw">
                      <b>{e.card.lemma}</b>
                      {e.card.phonetic?.uk && <div className="muted small">/{e.card.phonetic.uk}/</div>}
                    </td>
                    <td className="vzh">
                      {e.card.senses.slice(0, 3).map((x, i) => (
                        <span key={i}>
                          <i className="pos">{x.pos}</i> {x.zh}
                          {i < Math.min(3, e.card.senses.length) - 1 ? '；' : ''}
                        </span>
                      ))}
                    </td>
                    <td className="vctx">{e.contexts[0]?.sentence}</td>
                    <td className="vlv no-print">
                      <span className={`badge ${LEVEL_TONE[e.level]}`}>{e.level}</span>
                      {rareSenseOf(e) && <span className="badge rare-sense">熟词生义</span>}
                      {e.srs.nextReviewAt <= now && <Badge tone="warn">待复习</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>

      {open?.startsWith('?') && <DictSheet word={open.slice(1)} sentence="" source="单词本查词" onClose={() => setOpen(null)} />}
      {cur && (
        <div className="sheet-backdrop dict-backdrop" onClick={() => setOpen(null)}>
          <div className="sheet dict" onClick={(e) => e.stopPropagation()}>
            <div className="dict-head">
              <div>
                <b className="dict-word">{cur.card.lemma}</b> <span className={`badge ${LEVEL_TONE[cur.level]}`}>{cur.level}</span>
                {cur.topic && <span className="badge">{cur.topic}</span>}
                <button
                  className={`chip small ${rareSenseOf(cur) ? 'on' : ''}`}
                  title="常见词的不常见意思：复习时会给原句，问这句里的意思"
                  onClick={() =>
                    db.vocab.update(cur.lemma, {
                      tags: [...(cur.tags || []).filter((t) => t !== '熟词生义' && t !== '不是熟词生义'), rareSenseOf(cur) ? '不是熟词生义' : '熟词生义'],
                    })
                  }
                >
                  {rareSenseOf(cur) ? '✓ 熟词生义' : '标成熟词生义'}
                </button>
              </div>
              <button className="ghost small" onClick={() => setOpen(null)}>
                ✕
              </button>
            </div>
            <ol className="dict-senses">
              {cur.card.senses.map((x, i) => (
                <li key={i}>
                  <span className="pos">{x.pos}</span> {x.zh}
                </li>
              ))}
            </ol>
            {Object.keys(cur.card.forms).length > 0 && (
              <p className="small">
                {Object.entries(cur.card.forms)
                  .map(([k, v]) => `${FORM_LABELS[k] || k} ${v}`)
                  .join(' · ')}
              </p>
            )}
            <h3>收录的原句</h3>
            <LookupArea source="单词本">
              {cur.contexts.length ? (
                <ul className="plain ctx-list">
                  {cur.contexts.map((c, i) => (
                    <li key={i}>
                      {c.sentence} <span className="muted small no-lookup">— {c.source || '查词'} · {new Date(c.addedAt).toLocaleDateString()}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">（没有原句）</p>
              )}
            </LookupArea>
            <p className="muted small">
              加入于 {new Date(cur.addedAt).toLocaleDateString()} · 下次复习 {new Date(cur.srs.nextReviewAt).toLocaleDateString()} · 复习 {cur.reviews.length} 次，对{' '}
              {cur.reviews.filter((r) => r.correct).length} 次
            </p>
            <button
              className="ghost danger"
              onClick={async () => {
                if (!confirm(`从单词本删除 ${cur.card.lemma}？`)) return;
                await db.vocab.delete(cur.lemma);
                setOpen(null);
              }}
            >
              从单词本删除
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
