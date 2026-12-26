import { isParentDevice } from '../lib/device';
import { getPhotoSyncState } from '../lib/photoSyncState';
import Storage from "../ui/Storage";
/** 用量统计 + 备份导出/导入 + 考前模式 */
import { useState } from 'react';
import { Card } from '../components';
import { db, type UsageLog } from '../lib/db';
import { exportBackup, importBackup } from '../lib/backup';
import { costOf } from '../lib/cost';
import { useLive } from '../lib/mistakes';
import { getImageSync, syncImages } from '../lib/imageSync';
import { reloadSettings, useSettings } from '../lib/settings';
import { pullAllForward } from '../lib/srs';
import { compareSyncVersions, type SyncComparison, fetchSnapshot, getDataSync, restoreSnapshot, setDataSync, syncData } from '../lib/sync';
import { getTbSource } from '../lib/textbook';

function ago(t?: number) {
  if (!t) return '还没有';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.round(m / 60)} 小时前` : new Date(t).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** 自动同步文字数据到私有仓库 + 从仓库恢复 */
function AutoSyncCard({ backup }: { backup: () => Promise<boolean> }) {
  const st = useLive(() => getDataSync(), []);
  const src = useLive(() => getTbSource(), []);
  const img = useLive(() => getImageSync(), []);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [comparison, setComparison] = useState<SyncComparison>();
  const [backedUp, setBackedUp] = useState(false);
  if (!st || !src) return null;
  const compare = async () => {
    setComparison(undefined);
    setBackedUp(false);
    setBusy(true);
    setMsg('');
    try { setComparison(await compareSyncVersions()); }
    catch (error) { setMsg(error instanceof Error ? error.message : '无法读取云端版本'); }
    finally { setBusy(false); }
  };
  const useLocal = async () => {
    if (!comparison || !backedUp || !confirm('确认 ZIP 已保存，本机是你要保留的完整版本？继续会替换云端当前同步快照。云端独有的改动会从当前快照移出，仍可在 Git 历史找到。本机资料不会改变。')) return;
    setBusy(true);
    try {
      const result = await syncData({ recovery: comparison });
      setMsg(result === 'uploaded' ? '已用本机版本同步。家长端拉取后会更新。'
        : result === 'skipped' ? '未同步。请确认已联网、同步已开启，且没有其他标签页正在同步。'
          : (await getDataSync()).lastError || '同步失败，本机资料仍在。');
      if (result === 'uploaded') {
        try { await syncImages(); }
        catch { setMsg('本机版本已同步。部分图片还没传完，可点「立即传图片」重试。'); }
      }
      if (result === 'uploaded' || result === 'error') {
        setComparison(undefined);
        setBackedUp(false);
      }
    } finally { setBusy(false); }
  };
  const now = async () => {
    setBusy(true);
    setMsg('');
    try {
      const photos = await getPhotoSyncState();
      if (photos.revision === photos.uploaded) await syncImages();
    } catch {
      setMsg('图片上传失败，请联网重试。为避免家长看到不完整的改动，本次手动同步已暂停。');
      setBusy(false);
      return;
    }
    const r = await syncData({ force: true });
    setBusy(false);
    setMsg(r === 'uploaded' ? '已同步' : r === 'error' ? '同步失败，看上面的原因' : '没有同步（没联网或没填 token）');
  };
  const restore = async () => {
    setBusy(true);
    setMsg('');
    try {
      const snap = await fetchSnapshot();
      const when = new Date(snap.savedAt).toLocaleString('zh-CN');
      if (!confirm(`用私有仓库里 ${when} 的同步数据（${snap.mistakes.length} 道错题、${snap.vocab.length} 个单词、${snap.essays.length} 篇作文）替换这台 iPad 上的文字数据？\n图片、API Key 不受影响。`)) return;
      const n = await restoreSnapshot(snap);
      await reloadSettings();
      setMsg(`已恢复：${n.mistakes} 道错题、${n.vocab} 个单词、${n.essays} 篇作文`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="自动同步到私有仓库">
      <p className="muted small">
        错题（文字）、单词本、作文、成绩、笔记、复习进度和设置会压缩后自动存到私有仓库 <code>{src.repo}</code> 的 <code>sync/</code>：打开应用和切到后台时检查，有变化才传。不含 API Key 和 token。错题和 Notes 用到的图片也会慢慢传到 <code>sync/images/</code>（每次最多 20 张），给「家长后台」看；完整备份还是靠上面的 zip。
      </p>
      <label className="row small">
        <input type="checkbox" checked={st.enabled} onChange={(e) => setDataSync({ enabled: e.target.checked })} /> 打开自动同步
      </label>
      {!src.token ? (
        <p className="small warn-text">还没有填 GitHub token（「资料 › 课本」页），填了才会同步。token 要有 Contents: Read and write 权限。</p>
      ) : (
        <p className="small">
          上次同步：{ago(st.lastAt)}
          {st.lastBytes ? `（${(st.lastBytes / 1024).toFixed(0)} KB）` : ''}
          {st.lastError && <span className="warn-text"> · 上次失败：{st.lastError}</span>}
          {img && (
            <>
              <br />
              图片：已传 {img.done.length} 张{img.left ? `，还有 ${img.left} 张下次接着传` : ''}
              {img.lastError && <span className="warn-text"> · 上次失败：{img.lastError}</span>}
            </>
          )}
        </p>
      )}
      {!isParentDevice() && <div className="card">
        <button disabled={busy || !src.token} onClick={compare}>核对本机与云端版本</button>
        {comparison && <>
          <p>本机：{comparison.local.mistakes} 道错题 · {comparison.local.vocab} 个单词 · {comparison.local.notes} 篇 Notes。最近可见修改 {comparison.local.at ? new Date(comparison.local.at).toLocaleString('zh-CN') : '—'}。</p>
          <p>云端：{comparison.remote.mistakes} 道错题 · {comparison.remote.vocab} 个单词 · {comparison.remote.notes} 篇 Notes。快照时间 {new Date(comparison.remote.at).toLocaleString('zh-CN')} · 版本 {comparison.sha.slice(0, 8)}。</p>
          <p className="small muted">数量无法判断哪边包含全部改动。只有确认本机内容完整、并保存了 ZIP 后，才继续用本机版本同步。</p>
          <div className="row wrap">
            <button disabled={busy} onClick={async () => {
              setBusy(true);
              try { setBackedUp(await backup()); } finally { setBusy(false); }
            }}>先导出本机 ZIP</button>
            <button className="primary" disabled={busy || !backedUp} onClick={useLocal}>使用本机版本继续同步</button>
          </div>
        </>}
      </div>}
      <div className="row wrap">
        <button disabled={busy || !src.token} onClick={now}>
          立即同步
        </button>
        <button
          className="ghost"
          disabled={busy || !src.token}
          onClick={async () => {
            setBusy(true);
            setMsg('正在传图片…');
            try {
              const n = await syncImages();
              setMsg(n ? `传了 ${n} 张图片` : '图片都传过了');
            } catch (e) {
              setMsg('传图片失败：' + (e instanceof Error ? e.message : String(e)));
            } finally {
              setBusy(false);
            }
          }}
        >
          立即传图片
        </button>
        <button className="ghost" disabled={busy || !src.token} onClick={restore}>
          从私有仓库恢复…
        </button>
      </div>
      <p className="muted small">换 iPad 或清了 Safari 数据：先在「课本」页填 token，再点「从私有仓库恢复」；然后导入最近的 zip 备份把图片补回来（先导入 zip，再从仓库恢复，文字以仓库为准）。</p>
      {msg && <p className="small">{msg}</p>}
    </Card>
  );
}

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
    thought:rows.reduce((a,r)=>a+(r.reasoningTokens||0),0),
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
  for (const r of rows || []) {const label=[r.role,r.model,r.purpose].join(' · ');byPurpose.set(label,[...(byPurpose.get(label)||[]),r])}
  const total = agg(rows || []);

  const doExport = async () => {
    setBusy(true);
    setMsg('');
    try {
      const { blob, name, counts } = await exportBackup();
      const file = new File([blob], name, { type: 'application/zip' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
      setMsg(`已导出 ${counts.mistakes} 道错题、${counts.vocab} 个单词、${counts.essays} 篇作文、${counts.images} 张图片（不含 API Key）。存到「文件」或网盘里。`);
      return true;
    } catch (e) {
      setMsg(`导出失败：${(e as Error).message}`);
      return false;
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
                  <th>输入（缓存）</th>
                  <th>输出（思考）</th>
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
                      <td>{k(a.inT)}（{k(a.hit)}）</td>
                      <td>{k(a.outT)}（{k(a.thought)}）</td>
                      <td>¥{a.cost.toFixed(3)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="备份">
        <Storage backup={doExport}/>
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

      <AutoSyncCard backup={doExport} />

      <Card title="考前模式">
        <p className="muted small">一键把所有题拉回今天复习。</p>
        <button onClick={examMode}>开启考前模式</button>
      </Card>
    </div>
  );
}
