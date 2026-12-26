import { useState } from 'react';
import { candidates, release, type Candidate } from '../lib/originals';
import { formatBytes } from '../lib/image';
import { isParentDevice } from '../lib/device';
export default function Storage({ backup, include, scope }: { backup: () => Promise<boolean>; include?: (row: Candidate) => boolean; scope?: string }) {
  const [rows, set] = useState<Candidate[]>();
  const [pick, select] = useState<string[]>([]);
  const [questionsOnly, setQuestionsOnly] = useState(true);
  const [saved, ready] = useState(false);
  if (isParentDevice()) return null;
  const visible = rows?.filter(r => (!questionsOnly || r.kind === 'question') && (!include || include(r))) || [];
  const selected = visible.filter(r => pick.includes(r.id));
  return (
    <details>
      <summary>管理本机原图{scope && ' · ' + scope} · 不清除 GitHub 文件和历史</summary>
      <button
        onClick={async () => {
          set(await candidates());
          select([]);
          ready(false);
        }}
      >
        扫描可释放空间
      </button>
      {rows && (
        <>
          <p>
            {visible.length} 张 · {formatBytes(visible.reduce((a, r) => a + r.bytes, 0))}
            。仅勾选已核对裁图或转写的项目，删除后无法重新裁原图。
          </p>
          <label><input type="checkbox" checked={questionsOnly} onChange={e => {
            setQuestionsOnly(e.target.checked); select([]); ready(false);
          }} />只看错题原截图</label>
          <button disabled={!visible.length} onClick={() => { select(visible.map(r => r.id)); ready(false); }}>全选预览中的图片</button>
          <p className="muted small">未核实替代图、仍有其他引用或归属不明的图片会保留。先备份，再确认清理。</p>
          {visible.map((r) => (
            <div key={r.id}>
              <label>
                <input
                  type="checkbox"
                  checked={pick.includes(r.id)}
                  onChange={(e) => {
                    select(e.target.checked ? [...pick, r.id] : pick.filter((id) => id !== r.id));
                    ready(false);
                  }}
                />
                {r.kind === 'note' ? '笔记截图' : '裁剪前原图'} · {r.label} · {formatBytes(r.bytes)}
              </label>
            </div>
          ))}
          {!!selected.length && (
            <>
              <button onClick={async () => ready(await backup())}>先导出完整备份</button>
              <button
                disabled={!saved}
                onClick={async () => {
                  if (confirm('确认 zip 已保存，删除所选 ' + selected.length + ' 张本机原图？'))
                    try {
                      await release(selected);
                      set(undefined);
                      ready(false);
                    } catch (e) {
                      alert(String(e));
                    }
                }}
              >
                确认清理
              </button>
            </>
          )}
        </>
      )}
    </details>
  );
}
