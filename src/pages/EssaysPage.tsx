/**
 * 作文（SPEC 7）：作文题库 + 每道题下的作文；「我的高频错误库」汇总多篇作文里反复出现的错误；AI 估分和老师分数对比。
 */
import { useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { errorBank } from '../lib/essay';
import { ClipBtn } from '../ui/Clip';
import { uid, useLive } from '../lib/mistakes';
import type { Essay, EssayPrompt, EssaySubject } from '../lib/types';

export function latestGrade(e: Essay) {
  return [...e.drafts].reverse().find((d) => d.grade)?.grade;
}

export async function startEssay(p: EssayPrompt): Promise<string> {
  const now = Date.now();
  const e: Essay = {
    id: uid(),
    promptId: p.id,
    subject: p.subject,
    task: p.task,
    drafts: [{ version: 1, images: [], title: '', transcript: '', confirmed: false, createdAt: now }],
    createdAt: now,
    updatedAt: now,
  };
  await db.essays.put(e);
  return e.id;
}

export default function EssaysPage({ go }: { go: (r: string) => void }) {
  const [subject, setSubject] = useState<EssaySubject>(() => (localStorage.getItem('essaySubject') as EssaySubject) || '语文');
  const prompts = useLive(() => db.essayPrompts.where('subject').equals(subject).reverse().sortBy('createdAt'), [subject]);
  const essays = useLive(() => db.essays.where('subject').equals(subject).toArray(), [subject]);
  if (!prompts || !essays) return <p className="muted">加载中…</p>;
  const pick = (s: EssaySubject) => {
    localStorage.setItem('essaySubject', s);
    setSubject(s);
  };
  const bank = errorBank(essays);
  const withTeacher = essays.filter((e) => e.teacherScore !== undefined && latestGrade(e));
  const avgGap = withTeacher.length ? withTeacher.reduce((a, e) => a + (latestGrade(e)!.total - e.teacherScore!), 0) / withTeacher.length : null;

  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>作文</h1>
        <div className="row">
          <div className="seg">
            {(['语文', '英语'] as EssaySubject[]).map((s) => (
              <button key={s} className={subject === s ? 'on' : ''} onClick={() => pick(s)}>
                {s}
              </button>
            ))}
          </div>
          <button className="primary" onClick={() => go(`eprompt/new-${subject === '英语' ? 'en' : 'zh'}`)}>
            ＋ 新作文题
          </button>
        </div>
      </div>
      <p className="muted small">流程：录作文题 → 拍作文（几页都行）→ AI 原样转写 → <b>你对照原图校对</b> → AI 逐句批注和估分 → 写修改稿再批，对比两稿。</p>

      {avgGap !== null && (
        <Card title="AI 估分 vs 老师分数">
          <p>
            {withTeacher.length} 篇有老师分数，AI 平均{avgGap >= 0 ? '高' : '低'} <b>{Math.abs(avgGap).toFixed(1)}</b> 分。
            {Math.abs(avgGap) <= 2 ? 'AI 估分比较靠谱。' : 'AI 估分偏差较大，参考批注就好，分数以老师为准。'}
          </p>
        </Card>
      )}

      {bank.length > 0 && (
        <Card
          title="📒 我的高频错误库"
          actions={
            <ClipBtn
              label="高频错误存进 Note"
              make={() => ({
                subject: subject,
                hint: subject === '英语' ? '高频错误' : '作文素材',
                title: `${subject}作文高频错误`,
                markdown: bank
                  .slice(0, 8)
                  .map((r) => `- **${r.kind}**：${r.essays} 篇 ${r.n} 次${r.recent >= 2 ? '（最近还在犯）' : ''}\n${r.examples
                    .slice(0, 2)
                    .map((x) => `  - ~~${x.original}~~${x.suggestion ? ` → **${x.suggestion}**` : ''}`)
                    .join('\n')}`)
                  .join('\n'),
              })}
            />
          }
        >
          <p className="muted small" style={{ marginTop: 0 }}>
            每篇只算最后批改的那一稿。<b>出现在 2 篇以上</b>的是自己的习惯性错误，下次写之前看一眼。
          </p>
          <div className="gstats">
            {bank.slice(0, 8).map((g) => (
              <div key={g.kind} className={`gstat ${g.essays >= 2 ? 'habit' : ''}`}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <b>
                    {g.kind} {g.essays >= 2 && <span className="badge warn">反复出现</span>}
                  </b>
                  <span className="muted small">
                    {g.essays} 篇 · {g.n} 次{g.recent ? ` · 最近 3 篇有 ${g.recent} 篇` : ''}
                  </span>
                </div>
                <div className="bar">
                  <span style={{ width: `${(g.n / Math.max(...bank.map((x) => x.n))) * 100}%` }} />
                </div>
                <ul className="plain small">
                  {g.examples.map((a, i) => (
                    <li key={i}>
                      <del>{a.original}</del>
                      {a.suggestion && <ins> {a.suggestion}</ins>}{' '}
                      <button className="linkish small" onClick={() => go(`essay/${a.essayId}`)}>
                        看原文
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      )}

      {!prompts.length && <p className="muted">还没有{subject}作文题。点右上角「＋ 新作文题」，可以拍题目让 AI 转写。</p>}
      {prompts.map((p) => {
        const mine = essays.filter((e) => e.promptId === p.id).sort((a, b) => b.updatedAt - a.updatedAt);
        return (
          <Card
            key={p.id}
            title={
              <>
                {p.title || p.text.slice(0, 24) || '（未命名作文题）'} <Badge>{p.task}</Badge>
              </>
            }
            actions={
              <>
                <button className="ghost small" onClick={() => go(`eprompt/${p.id}`)}>
                  编辑题目
                </button>
                <button
                  onClick={async () => {
                    go(`essay/${await startEssay(p)}`);
                  }}
                >
                  ✍️ 写这道题
                </button>
              </>
            }
          >
            {p.tags.length > 0 && (
              <div className="row wrap small">
                {p.tags.map((t) => (
                  <span key={t} className="chip">
                    {t}
                  </span>
                ))}
              </div>
            )}
            <p className="muted small clamp2">{p.text}</p>
            {mine.length > 0 && (
              <ul className="plain essay-list">
                {mine.map((e) => {
                  const g = latestGrade(e);
                  const last = e.drafts[e.drafts.length - 1];
                  return (
                    <li key={e.id}>
                      <button className="linkish" onClick={() => go(`essay/${e.id}`)}>
                        {last.title || '（无标题）'} · 第 {e.drafts.length} 稿
                      </button>
                      <span className="muted small">
                        {' '}
                        {new Date(e.updatedAt).toLocaleDateString()}
                        {!last.confirmed ? ' · 待校对' : !last.grade ? ' · 待批改' : ''}
                      </span>
                      {g && (
                        <Badge tone="info">
                          AI {g.total}/{g.max}
                        </Badge>
                      )}
                      {e.teacherScore !== undefined && <Badge tone="ok">老师 {e.teacherScore}</Badge>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        );
      })}
    </div>
  );
}
