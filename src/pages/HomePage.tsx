/** 首页 · 今日（SPEC 4.6） */
import { parentVariants } from '../lib/variantTodo';
import { liveNotes } from '../lib/kb';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { LAST_BACKUP_KEY } from '../lib/backup';
import { alive, useLive } from '../lib/mistakes';
import { inDailyReview, isLight, useSettings } from '../lib/settings';
import { DAY, dayStart, dueQueue } from '../lib/srs';
import { MISTAKE_SUBJECTS } from '../lib/types';

function ymdLocal(t: number) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function HomePage({ go }: { go: (r: string) => void }) {
  const s = useSettings();
  const all = useLive(() => db.mistakes.filter(alive).toArray(), []);
  // 只数数，不引 dict.ts（它会把 AI 调用代码带进首屏包）
  const vocab = useLive(async () => ({ total: await db.vocab.count(), due: await db.vocab.where('srs.nextReviewAt').belowOrEqual(Date.now()).count() }), []);
  // 昨天的日报、上周的周报出来了还没看 → 首页提醒
  const unseen = useLive(async () => {
    const t = Date.now();
    const keys = [`日报:${ymdLocal(t - DAY)}`, `周报:${ymdLocal(dayStart(t, -((new Date(t).getDay() + 6) % 7) - 7))}`];
    return (await db.reports.bulkGet(keys)).filter((r) => r && !r.seenAt).map((r) => r!.kind);
  }, []);
  const inboxCount = useLive(() => db.inbox.count(), []);
  // 家长后台发来、还没做的变式题
  const varTodo = useLive(async () => parentVariants(await db.mistakes.toArray()).filter((x) => !x.v.doneAt).length, []);
  // Note 复习：加入复习的篇数、今天到期的篇数
  const noteRev = useLive(async () => {
    // 错题在回收站里的 Note 不算
    const xs = liveNotes(await db.notes.toArray(), await db.mistakes.toArray()).filter((n) => n.review);
    return { total: xs.length, due: xs.filter((n) => n.review!.nextReviewAt <= Date.now()).length };
  }, []);
  const lastBackup = useLive(() => db.kv.get(LAST_BACKUP_KEY).then((r) => (r?.value as number) || 0), []);
  if (!all || !s || !vocab) return <p className="muted">加载中…</p>;
  const now = Date.now();
  const looped = all.filter((m) => !isLight(m.subject, s));
  const { queue, overflow } = dueQueue(all.filter((m) => inDailyReview(m, s)), now, s.dailyReviewCap);
  const words = { queue: Math.min(vocab.due, s.dailyVocabCap), overflow: Math.max(0, vocab.due - s.dailyVocabCap) };
  const pending = looped.filter((m) => m.status === '待复盘');
  const coreTodo = all.filter((m) => m.core && m.core.status !== '已确认');
  const weekStart = dayStart(now, -((new Date(now).getDay() + 6) % 7));
  const weekNew = all.filter((m) => m.createdAt >= weekStart).length;
  const inboxN = inboxCount || 0;
  const needBackup = all.length > 0 && now - (lastBackup || 0) > 7 * DAY;
  const bySubject = (xs: typeof all) => MISTAKE_SUBJECTS.map((sub) => [sub, xs.filter((m) => m.subject === sub).length] as const).filter(([, n]) => n);

  return (
    <div className="page">
      <h1>今日</h1>
      {!s.apiKey && (
        <p className="warnbox">
          还没有填 API Key：AI 识别和诊断用不了。<button className="ghost" onClick={() => go('settings')}>去设置</button>
        </p>
      )}
      {!!unseen?.length && (
        <p className="infobox">
          {unseen.map((k) => (k === '日报' ? '昨天的日报' : '上周的周报')).join('、')}出来了。
          <button className="ghost" onClick={() => go('reports')}>
            去看看
          </button>
        </p>
      )}
      {needBackup && (
        <p className="warnbox">
          {lastBackup ? '距离上次备份已超过 7 天' : '还没有备份过'}。数据只存在这台 iPad 上，建议导出一份。
          <button className="ghost" onClick={() => go('data')}>去备份</button>
        </p>
      )}
      <div className="stats">
        <Card>
          <div className="stat">
            <span className="muted">今天要复习</span>
            <b>{queue.length}</b>
            <div className="row wrap small">
              {bySubject(queue).map(([sub, n]) => (
                <Badge key={sub}>
                  {sub} {n}
                </Badge>
              ))}
              {overflow > 0 && <span className="muted">另有 {overflow} 题顺延</span>}
            </div>
            <button className="primary" disabled={!queue.length} onClick={() => go('review')}>
              开始复习
            </button>
          </div>
        </Card>
        <Card>
          <div className="stat">
            <span className="muted">待复盘</span>
            <b>{pending.length}</b>
            <div className="row wrap small">
              {bySubject(pending).map(([sub, n]) => (
                <Badge key={sub} tone="warn">
                  {sub} {n}
                </Badge>
              ))}
            </div>
            {pending.length > 0 && <button onClick={() => go(`m/${pending.sort((a, b) => a.createdAt - b.createdAt)[0].id}`)}>去复盘最早的一道</button>}
          </div>
        </Card>
        <Card>
          <div className="stat">
            <span className="muted">本周新增</span>
            <b>{weekNew}</b>
            <button className="primary" onClick={() => go('add')}>
              ＋ 录题
            </button>
            <button onClick={() => go('inbox')}>📥 快拍{inboxN ? ` · ${inboxN} 张待整理` : ''}</button>
            {varTodo ? <button onClick={() => go('variants')}>📝 变式待做 · {varTodo} 道</button> : null}
          </div>
        </Card>
      </div>
      {vocab.total > 0 && (
        <Card title="单词">
          <div className="row wrap">
            <span>
              今天要复习 <b>{words.queue}</b> 个词{words.overflow > 0 && <span className="muted small">（另有 {words.overflow} 个顺延）</span>} · 单词本共 {vocab.total} 个
            </span>
            <button className="primary" disabled={!words.queue} onClick={() => go('vocab-review')}>
              复习单词
            </button>
            <button className="ghost" onClick={() => go('vocab')}>
              单词本
            </button>
          </div>
        </Card>
      )}
      {!!noteRev?.total && (
        <Card title="Notes">
          <div className="row wrap">
            <span>
              {noteRev.due ? (
                <>
                  今天要复习 <b>{noteRev.due}</b> 篇 Note
                </>
              ) : (
                '今天没有要复习的 Note'
              )}
              <span className="muted small"> · 复习中共 {noteRev.total} 篇</span>
            </span>
            <button className="primary" disabled={!noteRev.due} onClick={() => go('note-review')}>
              复习 Notes
            </button>
          </div>
        </Card>
      )}
      {coreTodo.length > 0 && (
        <Card title={<>核心一句话待确认 <Badge tone="warn">{coreTodo.length}</Badge></>}>
          <ul className="plain">
            {coreTodo.slice(0, 5).map((m) => (
              <li key={m.id}>
                <button className="ghost" onClick={() => go(`m/${m.id}`)}>
                  {m.subject} · {m.core!.text.slice(0, 40)}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
