import { useState } from 'react';
import { previewRemote, removeRemote } from '../lib/remoteCleanup';

export default function RemoteCleanup() {
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof previewRemote>>>();
  const [pick, setPick] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const run = async (remove: boolean) => {
    if (
      remove &&
      !confirm(
        '确认从 ' +
          plan?.repo +
          ' 当前版本删除勾选的 ' +
          pick.length +
          ' 张图片？请确认学生已经上传全部最新改动，并保留备份。Git 历史仍可恢复。',
      )
    )
      return;
    setBusy(true);
    setMsg('');
    try {
      if (remove && plan) {
        const sha = await removeRemote(plan, pick);
        setMsg('已移除 ' + pick.length + ' 张，恢复时可查提交 ' + sha.slice(0, 8) + ' 的上一版。');
        setPlan(undefined);
      } else setPlan(await previewRemote());
    } catch (e) {
      setPlan(undefined);
      setMsg(String(e));
    } finally {
      setPick([]);
      setBusy(false);
    }
  };
  const size = (paths: string[]) =>
    ((plan?.files || []).filter((x) => paths.includes(x.path)).reduce((n, x) => n + x.size, 0) / 1048576).toFixed(2);
  return (
    <details className="small no-print">
      <summary>清理私库图片</summary>
      <p>
        先在学生端立即同步，再拉取最新。仅列出学生设备已移除、当前数据及家长资料无引用的同步图片。保留 Git 历史，仓库总容量不一定减少。
      </p>
      <button disabled={busy} onClick={() => run(false)}>
        预览可清理图片
      </button>
      {plan && (
        <>
          <p>
            {plan.repo} · 学生上传 {new Date(plan.savedAt).toLocaleString()} · 可清理 {plan.files.length} 张，
            {size(plan.files.map((x) => x.path))} MB
          </p>
          {!!plan.files.length && (
            <>
              <button disabled={busy} onClick={() => setPick(pick.length === plan.files.length ? [] : plan.files.map((x) => x.path))}>
                {pick.length === plan.files.length ? '取消全选' : '全选'}
              </button>
              <div style={{ maxHeight: '30vh', overflow: 'auto' }}>
                {plan.files.map((x) => (
                  <div key={x.path} style={{ display: 'block', overflowWrap: 'anywhere' }}>
                    <label><input
                      disabled={busy}
                      type="checkbox"
                      checked={pick.includes(x.path)}
                      onChange={(e) => setPick(e.target.checked ? [...pick, x.path] : pick.filter((p) => p !== x.path))}
                    />
                    {x.path} · {Math.ceil(x.size / 1024)} KB
                  </label>{' '}
                  <a href={'https://github.com/'+plan.repo+'/blob/'+plan.head+'/'+x.path} target="_blank" rel="noreferrer">查看原图</a>
                  </div>
                ))}
              </div>
              <button disabled={busy || !pick.length} onClick={() => run(true)}>
                删除所选（{pick.length} 张 · {size(pick)} MB）
              </button>
            </>
          )}
        </>
      )}
      <p role="status">{busy ? '正在核对仓库…' : msg}</p>
    </details>
  );
}
