/**
 * 单词本（SPEC 6.2）：查词、按时间 / 课标级别 / 话题分组、打印 A4 词表（可隐藏中文做默写版）。
 */
import { useEffect, useRef, useState } from 'react';
import { loadTbVocab, pepLocs, type TbVocab } from '../lib/tbvocab';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { addToVocab, classifyTopics, dropSense, dueVocab, rareSenseOf, senseTracks, spellStats } from '../lib/dict';
import { explainError } from '../lib/llm';
import { useLive } from '../lib/mistakes';
import { useSettings } from '../lib/settings';
import type { VocabEntry, VocabLevel } from '../lib/types';
import { DictExtras, DictPhonetics, DictSheet, LookupArea } from '../ui/Lookup';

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
  const [slowOnly, setSlowOnly] = useState(false);
  const [lookupWord, setLookupWord] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [printZh, setPrintZh] = useState(true);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [tb, setTb] = useState<TbVocab | null>(null);
  /** 列表 / 背诵：背诵是一张一张过，先想意思再看，不记复习进度 */
  const [mode, setMode] = useState<'列表' | '背诵'>('列表');
  const [idx, setIdx] = useState(0);
  const [faceUp, setFaceUp] = useState(false);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  // 课本那一列要用课本词表（只有词、位置、次数，没有课本原文）
  useEffect(() => {
    loadTbVocab().then(setTb, () => setErr('课本词表加载失败'));
  }, []);
  // 换了分组 / 筛选 / 模式，从第一个词重新开始
  useEffect(() => {
    setIdx(0);
    setFaceUp(false);
  }, [group, q, rareOnly, slowOnly, mode]);
  if (!all || !s) return <p className="muted">加载中…</p>;

  const now = Date.now();
  const { queue } = dueVocab(all, now, s.dailyVocabCap ?? 30);
  const shown = all
    .filter((e) => !rareOnly || !!rareSenseOf(e))
    .filter((e) => !slowOnly || isSlow(e))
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
  /** 背诵模式当前这张卡（筛选后剩下的词） */
  const study = shown.length ? shown[Math.min(idx, shown.length - 1)] : undefined;
  /** 课本那一列：人教版单词表里的位置（不在表里就空） */
  const tbWhere = (e: VocabEntry) => {
    if (!tb) return '';
    const w = tb.byWord.get(e.lemma) || tb.byWord.get(e.card.word.toLowerCase());
    return w ? pepLocs(tb, w)[0] || '其他版本' : '不在单词表';
  };
  const step = (d: 1 | -1) => {
    if (!shown.length) return;
    setIdx((i) => (Math.min(i, shown.length - 1) + d + shown.length) % shown.length);
    setFaceUp(false);
  };

  return (
    <div className="page">
      <div className="row wrap no-print" style={{ justifyContent: 'space-between' }}>
        <h1>单词本</h1>
        <div className="row wrap">
          <div className="seg" role="tablist" aria-label="单词本视图">
            {(['列表', '背诵'] as const).map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
                {m}
              </button>
            ))}
          </div>
          <button className="primary" disabled={!queue.length} onClick={() => go('vocab-review')}>
            {queue.length ? `开始复习（${queue.length} 个）` : '今天没有要复习的词'}
          </button>
        </div>
      </div>

      <Card className="no-print">
        <form
          className="row wrap"
          onSubmit={(e) => {
            e.preventDefault();
            if (lookupWord.trim()) setOpen(`?${lookupWord.trim()}`);
          }}
        >
          <input value={lookupWord} onChange={(e) => setLookupWord(e.target.value)} placeholder="输入单词或短语查词" style={{ flex: 1, minWidth: 200 }} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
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
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="在单词本里搜" style={{ width: 180 }} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <label className="row small">
          <input type="checkbox" checked={rareOnly} onChange={(e) => setRareOnly(e.target.checked)} /> 只看熟词生义（{all.filter((e) => rareSenseOf(e)).length}）
        </label>
        <label className="row small" title="最近一次复习选了「认识，但不够熟练」">
          <input type="checkbox" checked={slowOnly} onChange={(e) => setSlowOnly(e.target.checked)} /> 只看不够熟练（{all.filter(isSlow).length}）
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
        {mode === '列表' && (
          <>
            <label className="check">
              <input type="checkbox" checked={!printZh} onChange={(e) => setPrintZh(!e.target.checked)} />
              默写版（隐藏中文）
            </label>
            <button onClick={() => window.print()} disabled={!all.length}>
              🖨 打印词表
            </button>
          </>
        )}
      </div>
      {err && <p className="err">{err}</p>}
      <SpellStatsCard all={all} />

      {!all.length && <p className="muted">单词本还是空的。</p>}
      {mode === '列表' ? (
        <div className={`vocab-print ${printZh ? '' : 'hide-zh'}`}>
          <h2 className="print-only">单词本 · {new Date().toLocaleDateString()}{printZh ? '' : '（默写版）'}</h2>
          {keys.map((k) => (
            <section key={k} className="vgroup">
              <h3>
                {k} <span className="muted small">{groups.get(k)!.length} 个</span>
              </h3>
              <table className="vtable">
                <thead>
                  <tr>
                    <th>单词</th>
                    <th>中文</th>
                    <th className="no-print">课本</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.get(k)!.map((e) => (
                    <tr key={e.lemma} onClick={() => setOpen(e.lemma)}>
                      <td className="vw">
                        <b>{e.card.lemma}</b>
                        {e.card.phonetic?.uk && <div className="muted small vocab-phonetic">/{e.card.phonetic.uk}/</div>}
                        <div className="small no-print" style={{ marginTop: 2 }}>
                          <span className={`badge ${LEVEL_TONE[e.level]}`}>{e.level}</span>
                          {rareSenseOf(e) && <span className="badge rare-sense">熟词生义</span>}
                          {senseTracks(e).length > 1 && <span className="badge info">{senseTracks(e).length} 个意思</span>}
                          {isSlow(e) && <span className="badge">不够熟练</span>}
                          {e.srs.nextReviewAt <= now && <Badge tone="warn">待复习</Badge>}
                        </div>
                      </td>
                      <td className="vzh">
                        {e.card.senses.map((x, i) => (
                          <span key={i}>
                            <i className="pos">{x.pos}</i> {x.zh}
                            {i < e.card.senses.length - 1 ? '；' : ''}
                          </span>
                        ))}
                      </td>
                      <td className="vb no-print">{tbWhere(e) || '…'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      ) : (
        <Card className="vocab-study">
          {study ? (
            <div
              onTouchStart={(e) => {
                const t = e.touches[0];
                swipe.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
              }}
              onTouchEnd={(e) => {
                const s0 = swipe.current;
                swipe.current = null;
                if (!s0) return;
                const t = e.changedTouches[0];
                const dx = t.clientX - s0.x;
                if (Math.abs(dx) > 80 && Math.abs(t.clientY - s0.y) < 60) step(dx < 0 ? 1 : -1);
              }}
            >
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="small muted">
                  {Math.min(idx, shown.length - 1) + 1} / {shown.length}
                </span>
                <span className="small muted">{keyOf(study)}</span>
              </div>
              <div className="vs-word">{study.card.lemma}</div>
              <DictPhonetics card={study.card} />
              {faceUp ? (
                <div className="vs-body">
                  <ol className="dict-senses">
                    {study.card.senses.map((x, i) => (
                      <li key={i}>
                        <span className="pos">{x.pos}</span> {x.zh}
                      </li>
                    ))}
                  </ol>
                  <p className="small" style={{ margin: '8px 0' }}>
                    <span className={`badge ${LEVEL_TONE[study.level]}`}>{study.level}</span>
                    {tbWhere(study) && <span className="muted"> · 课本：{tbWhere(study)}</span>}
                    {rareSenseOf(study) && <span className="badge rare-sense" style={{ marginLeft: 6 }}>熟词生义</span>}
                  </p>
                  {study.contexts[0]?.sentence && <blockquote className="dict-ctx">{study.contexts[0].sentence}</blockquote>}
                </div>
              ) : (
                <p className="muted small" style={{ margin: '22px 0' }}>
                  先想它的意思，再点「看中文」。
                </p>
              )}
              <div className="row vs-nav">
                <button onClick={() => step(-1)}>← 上一个</button>
                {faceUp ? (
                  <button onClick={() => setFaceUp(false)}>再盖住</button>
                ) : (
                  <button className="primary" onClick={() => setFaceUp(true)}>
                    看中文
                  </button>
                )}
                <button onClick={() => step(1)}>下一个 →</button>
              </div>
              <p className="muted small" style={{ margin: '10px 0 6px' }}>
                这里只是背，不记复习进度；按间隔复习点上面的「开始复习」。左右滑也能翻。
              </p>
              <button className="ghost small" onClick={() => setOpen(study.lemma)}>
                看完整词卡
              </button>
            </div>
          ) : (
            <p className="muted">筛选后没有词。</p>
          )}
        </Card>
      )}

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
            <DictPhonetics card={cur.card} />
            <SenseList e={cur} />
            <DictExtras card={cur.card} onPick={(w) => setOpen(all.some((x) => x.lemma === w.toLowerCase()) ? w.toLowerCase() : `?${w}`)} />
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

/** 最近一次复习自评「认识，但不够熟练」 */
function isSlow(e: VocabEntry): boolean {
  return e.reviews[e.reviews.length - 1]?.rating === '慢';
}

/** 按词义收藏：每个意思一行，收了的显示进度；☆ 收藏 / ★ 取消 */
function SenseList({ e }: { e: VocabEntry }) {
  const tracks = new Map(senseTracks(e).map((t) => [t.sense, t]));
  const multi = e.card.senses.length > 1;
  return (
    <>
      <ol className="dict-senses">
        {e.card.senses.map((x, i) => {
          const t = tracks.get(i);
          return (
            <li key={i} className={t && tracks.size > 1 ? 'on' : ''}>
              <span className="pos">{x.pos}</span> {x.zh}
              {t && tracks.size > 1 && (
                <span className="muted small">
                  {' '}
                  · 第 {t.step + 1} 轮 · {t.nextReviewAt <= Date.now() ? '待复习' : `${new Date(t.nextReviewAt).toLocaleDateString()} 复习`}
                </span>
              )}
              {multi && (
                <button
                  className={`ghost small sense-star ${t ? 'on' : ''}`}
                  aria-label={t ? `取消收藏第 ${i + 1} 个意思` : `收藏第 ${i + 1} 个意思`}
                  disabled={!!t && tracks.size <= 1}
                  onClick={async () => {
                    if (t) await db.vocab.put(dropSense(e, i));
                    else await addToVocab(e.card, e.level, { sense: i });
                  }}
                >
                  {t ? '★' : '☆'}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {multi && <p className="muted small" style={{ marginTop: -4 }}>★ 收藏了的意思分开复习、分开记掌握状态。</p>}
    </>
  );
}

/** 拼写错因统计（最近 60 天），看自己最常犯哪一类 */
function SpellStatsCard({ all }: { all: VocabEntry[] }) {
  const st = spellStats(all);
  if (!st.length) return null;
  const total = st.reduce((a, b) => a + b.n, 0);
  return (
    <Card title="✏️ 我的拼写错因（最近 60 天）" className="no-print">
      <div className="row wrap">
        {st.map((x) => (
          <span key={x.kind} className="kv" title={x.words.join(', ')}>
            <b>{x.kind}</b> {x.n} 次 <span className="muted small">（{Math.round((x.n / total) * 100)}%）· {x.words.slice(0, 4).join(', ')}</span>
          </span>
        ))}
      </div>
      <p className="muted small" style={{ marginBottom: 0 }}>
        {SPELL_TIP[st[0].kind]}
      </p>
    </Card>
  );
}
const SPELL_TIP: Record<string, string> = {
  漏字母: '最常漏字母：拼的时候按音节拆开读（in-ter-est-ing），每个音节对一下字母。',
  多字母: '最常多写字母：注意不发音的部分别凭感觉补字母，对照描写时留意。',
  字母顺序: '最常把字母顺序写反（ie / ei、-le / -el）：这类词单独抄一遍、读出字母顺序。',
  双写: '最常错在双写：记住重读闭音节结尾加 -ing / -ed 要双写（begin → beginning），其他不双写。',
  元音: '最常错在元音字母：发音相近的元音（a / e、i / y）按词根记，比如 separate 里的 par。',
  写错字母: '最常写错个别字母：错过的词描写时放慢，盯住写错的那个位置。',
  词形: '最常错在词形：看清句子要的是过去式、复数还是比较级，填空前先判断成分。',
  其他: '拼写差得比较多的词：先回到「看词说义」把词认熟，再练拼写。',
};
