/**
 * 快拍收件箱：做完题花 30 秒连续拍照扔进来，不用框题、不用分类。
 * 后台自动转写题目 + AI 预诊断；周末或课间再一道道「整理」（进录题页，结果、题型、课次已经预选好）。
 */
import { useEffect, useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { addToInbox, processInbox, removeInboxItem, retryInbox } from '../lib/inbox';
import { compressImage } from '../lib/image';
import { useImageURL, useLive } from '../lib/mistakes';
import { useSettings } from '../lib/settings';
import { MISTAKE_SUBJECTS, SOURCE_KINDS, type InboxItem, type MistakeSubject } from '../lib/types';
import { FigMd } from '../ui/QuestionView';

export const DRAFT_KEY = 'addDraft';
const LAST = 'inboxSubject';

function Shot({ id }: { id: string }) {
  const url = useImageURL(id);
  return url ? <img src={url} alt="照片" className="inbox-shot" /> : <div className="inbox-shot" />;
}

/** 把收件箱里的一道题交给录题页（作为草稿）；录题页已有没保存的草稿时先问 */
export async function sortItem(it: InboxItem, go: (r: string) => void) {
  const cur = (await db.kv.get(DRAFT_KEY))?.value as { m?: { id: string; images: { photos: string[] }; stem: { markdown: string } } } | undefined;
  if (cur?.m && (cur.m.images.photos.length || cur.m.stem.markdown.trim())) {
    if (!confirm('录题页还有一道没保存的题。用收件箱这道替换它吗？（那道题会被放弃）')) return;
    await db.images.where('mistakeId').equals(cur.m.id).delete();
  }
  await db.kv.put({ key: DRAFT_KEY, value: { m: it.m, boxes: [] } });
  await removeInboxItem(it.id, true);
  go('add');
}

export default function InboxPage({ go }: { go: (r: string) => void }) {
  const items = useLive(() => db.inbox.orderBy('createdAt').reverse().toArray(), []);
  const s = useSettings();
  const [subject, setSubject] = useState<MistakeSubject>(() => (localStorage.getItem(LAST) as MistakeSubject) || '数学');
  const [kind, setKind] = useState<InboxItem['m']['source']['kind']>('作业');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    processInbox().catch(() => {});
  }, []);
  const shoot = async (files: File[]) => {
    setBusy(`处理 ${files.length} 张照片…`);
    try {
      const blobs: Blob[] = [];
      for (const f of files) blobs.push(await compressImage(f));
      await addToInbox(subject, blobs, kind);
    } finally {
      setBusy('');
    }
  };
  if (!items) return <p className="muted">加载中…</p>;
  const ready = items.filter((x) => x.state === '待整理').length;
  return (
    <>
      <h1>📥 快拍收件箱</h1>
      <Card>
        <p className="muted small">做完题连拍几张扔进来就行：一张照片一道题，不用框题、不用分类。AI 在后台转写题目、预选结果和课次，等周末或课间再来一道道整理。</p>
        <div className="seg wrap">
          {MISTAKE_SUBJECTS.map((x) => (
            <button
              key={x}
              className={subject === x ? 'on' : ''}
              onClick={() => {
                setSubject(x);
                localStorage.setItem(LAST, x);
              }}
            >
              {x}
            </button>
          ))}
        </div>
        <div className="row wrap" style={{ marginTop: 10 }}>
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="来源">
            {SOURCE_KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <label className="btn primary big">
            📷 拍照 / 选照片（可多选）
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                const fs = [...(e.target.files || [])];
                e.target.value = '';
                if (fs.length) shoot(fs);
              }}
            />
          </label>
          {busy && <span className="small muted">{busy}</span>}
        </div>
        {s && !s.apiKey && <p className="small warn-text">还没有填 API Key：照片先存着，填了 Key 以后自动转写。</p>}
      </Card>

      {!items.length ? (
        <p className="muted">收件箱是空的。</p>
      ) : (
        <>
          <p className="small">
            共 {items.length} 张{ready ? `，${ready} 张已经预处理好，可以整理` : ''}。
          </p>
          <div className="inbox-grid">
            {items.map((it) => (
              <Card key={it.id}>
                <div className="inbox-item">
                  <Shot id={it.m.images.photos[0]} />
                  <div className="inbox-body">
                    <div className="row wrap small">
                      <Badge tone="info">{it.m.subject}</Badge>
                      <span className="muted">
                        {it.m.source.kind} · {new Date(it.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </span>
                      {it.state === '待整理' ? (
                        <Badge tone="ok">可以整理</Badge>
                      ) : it.state === '失败' ? (
                        <Badge tone="warn">没处理成</Badge>
                      ) : (
                        <Badge>{it.state === '处理中' ? `${it.step || '处理中'}…` : '排队中'}</Badge>
                      )}
                    </div>
                    {it.m.stem.markdown ? (
                      <div className="inbox-stem small">
                        <FigMd text={it.m.stem.markdown.slice(0, 120) + (it.m.stem.markdown.length > 120 ? '…' : '')} />
                      </div>
                    ) : null}
                    {it.m.diagnosis && (
                      <p className="small muted">
                        AI 预选：{it.m.outcome}
                        {it.m.diagnosis.reason ? ` · ${it.m.diagnosis.reason.slice(0, 40)}` : ''}
                      </p>
                    )}
                    {it.error && <p className="small warn-text">{it.error}</p>}
                    <div className="row wrap">
                      <button className="primary small" onClick={() => sortItem(it, go)}>
                        整理 →
                      </button>
                      {it.state === '失败' && (
                        <button className="small" onClick={() => retryInbox(it.id)}>
                          重试
                        </button>
                      )}
                      <button className="ghost small" onClick={() => confirm('删掉这张照片？') && removeInboxItem(it.id)}>
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </>
  );
}
