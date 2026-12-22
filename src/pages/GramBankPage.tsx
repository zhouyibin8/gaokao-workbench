/**
 * 语法填空错空归类：所有拆出来的语法填空卡按考点（时态、非谓语、词性转换…）分组，错得多的考点排前面。
 * 一眼看出自己到底是哪类语法点不行，而不是一道一道看。
 */
import { useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { gramBank } from '../lib/english';
import { useLive } from '../lib/mistakes';

export default function GramBankPage({ go }: { go: (r: string) => void }) {
  const all = useLive(() => db.mistakes.where('subject').equals('英语').toArray(), []);
  const [open, setOpen] = useState<string | null>(null);
  if (!all) return <p className="muted">加载中…</p>;
  const groups = gramBank(all);
  const total = groups.reduce((a, g) => a + g.items.length, 0);
  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>🧩 语法填空 · 错空按考点归类</h1>
        <button className="ghost" onClick={() => history.back()}>
          ← 返回
        </button>
      </div>
      {!total && <p className="muted">还没有语法填空卡。在英语语法填空错题里点「＋ 拆成语法填空卡」。</p>}
      {total > 0 && (
        <Card>
          <p className="small" style={{ marginTop: 0 }}>
            共 {total} 个错空。复习时会先让你判断「这空考什么」，再填。
          </p>
          <div className="gstats">
            {groups.map((g) => (
              <div key={g.cat} className="gstat">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <b>{g.cat}</b>
                  <span className="muted">
                    {g.items.length} 空{g.items.some((x) => x.misses) ? ` · 复习又错 ${g.items.reduce((a, x) => a + x.misses, 0)} 次` : ''}
                  </span>
                </div>
                <div className="bar">
                  <span style={{ width: `${(g.items.length / groups[0].items.length) * 100}%` }} />
                </div>
                <button className="ghost small" onClick={() => setOpen(open === g.cat ? null : g.cat)}>
                  {open === g.cat ? '收起' : '看这些空'}
                </button>
              </div>
            ))}
          </div>
        </Card>
      )}
      {groups
        .filter((g) => open === null || open === g.cat)
        .map((g) => (
          <Card key={g.cat} title={<>{g.cat} <Badge>{g.items.length}</Badge></>}>
            <ul className="plain gram-bank">
              {g.items.map((x, i) => (
                <li key={i}>
                  <span lang="en">
                    {x.card.sentence.replace(/_{2,}/, `____${x.card.hint ? ` (${x.card.hint})` : ''}`)}
                  </span>{' '}
                  → <b lang="en">{x.card.answer}</b>
                  {x.card.rule && <span className="muted small"> · {x.card.rule}</span>}
                  {x.misses > 0 && <span className="bad-text small"> · 复习错 {x.misses} 次</span>}{' '}
                  <button className="linkish small" onClick={() => go(`m/${x.micro?.id || x.parent.id}`)}>
                    {x.micro ? '卡片' : '原题'}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        ))}
    </div>
  );
}
