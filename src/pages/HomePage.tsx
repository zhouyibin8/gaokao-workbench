/** 首页 · 今日（SPEC 4.6） */
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { LAST_BACKUP_KEY } from '../lib/backup';
import { useLive } from '../lib/mistakes';
import { isLight, useSettings } from '../lib/settings';
import { DAY, dayStart, dueQueue } from '../lib/srs';
import { MISTAKE_SUBJECTS } from '../lib/types';

export default function HomePage({ go }: { go: (r: string) => void }) {
  const s = useSettings();
  const all = useLive(() => db.mistakes.toArray(), []);
  // 只数数，不引 dict.ts（它会把 AI 调用代码带进首屏包）
  const vocab = useLive(async () => ({ total: await db.vocab.count(), due: await db.vocab.where('srs.nextReviewAt').belowOrEqual(Date.now()).count() }), []);
  const lastBackup = useLive(() => db.kv.get(LAST_BACKUP_KEY).then((r) => (r?.value as number) || 0), []);
  if (!all || !s || !vocab) return <p className="muted">加载中…</p>;
  const now = Date.now();
  const looped = all.filter((m) => !isLight(m.subject, s));
  const { queue, overflow } = dueQueue(looped, now, s.dailyReviewCap);
  const words = { queue: Math.min(vocab.due, s.dailyVocabCap), overflow: Math.max(0, vocab.due - s.dailyVocabCap) };
  const pending = looped.filter((m) => m.status === '待复盘');
  const coreTodo = all.filter((m) => m.core && m.core.status !== '已确认');
  const weekStart = dayStart(now, -((new Date(now).getDay() + 6) % 7));
  const weekNew = all.filter((m) => m.createdAt >= weekStart).length;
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
