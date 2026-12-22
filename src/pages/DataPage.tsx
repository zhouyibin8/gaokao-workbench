/** 用量统计 + 备份导出/导入 + 考前模式 */
import { useState } from 'react';
import { Card } from '../components';
import { db, type UsageLog } from '../lib/db';
import { exportBackup, importBackup } from '../lib/backup';
import { costOf } from '../lib/cost';
import { useLive } from '../lib/mistakes';
import { reloadSettings, useSettings } from '../lib/settings';
import { pullAllForward } from '../lib/srs';

function agg(rows: UsageLog[]) {
  let cost = 0;
  let unknown = false;
  for (const r of rows) {
    const c = costOf(r);
    if (c === null) unknown = true;
    else cost += c;
  }
  return {
    n: rows.length,
    fail: rows.filter((r) => !r.ok).length,
    inT: rows.reduce((a, r) => a + r.inTokens, 0),
    hit: rows.reduce((a, r) => a + (r.cacheHitTokens || 0), 0),
    outT: rows.reduce((a, r) => a + Math.max(0, r.outTokens), 0),
    cost,
    unknown,
  };
}
const k = (n: number) => (n >= 1e4 ? `${(n / 1e4).toFixed(1)} 万` : String(n));

export default function DataPage() {
  const s = useSettings();
  const mon0 = (() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  })();
  const rows = useLive(() => db.usage.where('at').aboveOrEqual(mon0).toArray(), [mon0]);
  const counts = useLive(async () => ({ m: await db.mistakes.count(), i: await db.images.count(), v: await db.vocab.count(), e: await db.essays.count() }), []);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const byPurpose = new Map<string, UsageLog[]>();
  for (const r of rows || []) byPurpose.set(r.purpose, [...(byPurpose.get(r.purpose) || []), r]);
  const total = agg(rows || []);

  const doExport = async () => {
    setBusy(true);
    setMsg('');
    try {
      const { blob, name, counts } = await exportBackup();
      const file = new File([blob], name, { type: 'application/zip' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: name }).catch(() => {});
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
      setMsg(`已导出 ${counts.mistakes} 道错题、${counts.vocab} 个单词、${counts.essays} 篇作文、${counts.images} 张图片（不含 API Key）。存到「文件」或网盘里。`);
    } catch (e) {
      setMsg(`导出失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const doImport = async (f: File) => {
    if (!confirm('用这份备份替换这台设备上的全部错题？（API Key 保留）')) return;
    setBusy(true);
    try {
      const r = await importBackup(f);
      await reloadSettings();
      setMsg(`已恢复 ${r.mistakes} 道错题、${r.vocab} 个单词、${r.essays} 篇作文、${r.images} 张图片。`);
    } catch (e) {
      setMsg(`导入失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const examMode = async () => {
    if (!confirm('考前模式：把所有已复盘的题（包括已掌握的）都排到今天复习？')) return;
    const all = await db.mistakes.toArray();
    await db.mistakes.bulkPut(all.map((m) => (m.deletedAt ? m : pullAllForward(m, Date.now()))));
    setMsg('已把所有题排到今天，可以去「今日」开始复习（每天仍有上限，超出的顺延）。');
  };

  return (
    <div className="page">
      <h1>用量与备份</h1>
      <Card title="本月用量">
        <p>
          调用 {total.n} 次{total.fail ? `（失败 ${total.fail}）` : ''} · 输入 {k(total.inT)} tokens（缓存命中 {k(total.hit)}）· 输出 {k(total.outT)} tokens
        </p>
        <p>
          估算费用 <b>¥{total.cost.toFixed(2)}</b>
          {s && <span className="muted"> / 软上限 ¥{s.monthlySoftLimitCNY}</span>}
          {total.unknown && <span className="muted small">（部分模型没有价格，未计入）</span>}
        </p>
        {s && total.cost > s.monthlySoftLimitCNY && <p className="warnbox">本月已超过软上限。实际扣费以 DeepSeek 控制台为准。</p>}
        <p className="small muted">按 DeepSeek 官方价格估算（高峰时段 9–12、14–18 点原价，其余半价）。实际以平台账单为准。</p>
        {byPurpose.size > 0 && (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>用途</th>
                  <th>次数</th>
                  <th>输入</th>
                  <th>输出</th>
                  <th>费用</th>
                </tr>
              </thead>
              <tbody>
                {[...byPurpose.entries()]
                  .map(([p, rs]) => [p, agg(rs)] as const)
                  .sort((a, b) => b[1].cost - a[1].cost)
                  .map(([p, a]) => (
                    <tr key={p}>
                      <td>{p}</td>
                      <td>{a.n}</td>
                      <td>{k(a.inT)}</td>
                      <td>{k(a.outT)}</td>
                      <td>¥{a.cost.toFixed(3)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="备份">
        <p className="muted small">
          数据只存在这台 iPad 的浏览器里（{counts ? `${counts.m} 道错题、${counts.v} 个单词、${counts.e} 篇作文、${counts.i} 张图片` : '…'}）。删除主屏幕图标或清除 Safari 数据会一起删掉，请定期导出。
        </p>
        <div className="row wrap">
          <button className="primary" disabled={busy} onClick={doExport}>
            导出备份（zip）
          </button>
          <label className="btn">
            从备份恢复
            <input
              type="file"
              accept=".zip,application/zip"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) doImport(f);
              }}
            />
          </label>
        </div>
        {msg && <p className="small">{msg}</p>}
      </Card>

      <Card title="考前模式">
        <p className="muted small">一键把所有题拉回今天复习。</p>
        <button onClick={examMode}>开启考前模式</button>
      </Card>
    </div>
  );
}
