/**
 * 作文题（SPEC 7.1）：拍照或输入材料、题干、要求，打标签。拍照可以让 AI 转写题目文字。
 */
import { useEffect, useState } from 'react';
import { Card } from '../components';
import { transcribeEssay, transcribeStem } from '../lib/ai';
import { splitOpeners } from '../lib/essay';
import { db } from '../lib/db';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import { putImage, uid, useImageURL } from '../lib/mistakes';
import { ESSAY_TASKS, type EssayPrompt, type EssaySubject, type EssayTask } from '../lib/types';
import PhotoCropper from '../ui/PhotoCropper';
import { startEssay } from './EssaysPage';

const TAG_SUGGEST: Record<EssayTask, { label: string; tags: string[] }[]> = {
  语文作文: [
    { label: '材料类型', tags: ['单则材料', '多则材料', '引语类', '漫画类', '任务驱动型', '命题作文', '话题作文'] },
    { label: '主题', tags: ['家国情怀', '青春成长', '科技与人文', '传统文化', '时代精神', '思辨关系', '自然与生命', '劳动与奋斗'] },
  ],
  应用文: [{ label: '应用文类型', tags: ['邀请信', '建议信', '感谢信', '通知', '介绍', '申请信', '道歉信', '咨询信', '倡议书', '演讲稿', '投稿'] }],
  读后续写: [{ label: '续写主题', tags: ['人与自我', '人与社会', '人与自然', '亲情', '友情', '成长', '冒险', '善良与帮助'] }],
};

function Thumb({ id, onRemove }: { id: string; onRemove: () => void }) {
  const url = useImageURL(id);
  return (
    <figure className="thumb">
      {url && <img src={url} alt="题目照片" />}
      <button className="x" onClick={onRemove} aria-label="删除">
        ×
      </button>
    </figure>
  );
}

export default function EssayPromptPage({ arg, go }: { arg: string; go: (r: string) => void }) {
  const [p, setP] = useState<EssayPrompt | null>(null);
  const [crop, setCrop] = useState<Blob | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [passBusy, setPassBusy] = useState('');

  useEffect(() => {
    (async () => {
      if (arg.startsWith('new')) {
        const subject: EssaySubject = arg.endsWith('-en') ? '英语' : '语文';
        setP({ id: uid(), subject, task: ESSAY_TASKS[subject][0], title: '', text: '', images: [], tags: [], createdAt: Date.now() });
      } else setP((await db.essayPrompts.get(arg)) || null);
    })();
  }, [arg]);
  if (!p) return <p className="muted">加载中…</p>;
  const set = (patch: Partial<EssayPrompt>) => setP({ ...p, ...patch });
  const toggleTag = (t: string) => set({ tags: p.tags.includes(t) ? p.tags.filter((x) => x !== t) : [...p.tags, t] });

  /** 拍原文：多张按顺序转写，接在已有原文后面；能认出 Paragraph 1/2 的话顺便填段首句 */
  const addPassage = async (files: File[]) => {
    setPassBusy('AI 转写原文…');
    setErr('');
    try {
      const pages: Blob[] = [];
      for (const f of files) pages.push(await compressImage(f));
      const r = await transcribeEssay(pages, '英语');
      const text = r.text;
      const found = splitOpeners(text);
      setP((cur) =>
        cur
          ? {
              ...cur,
              passage: [cur.passage?.trim(), found.passage].filter(Boolean).join('\n\n'),
              openers: found.openers.length ? [found.openers[0] || cur.openers?.[0] || '', found.openers[1] || cur.openers?.[1] || ''] : cur.openers,
            }
          : cur,
      );
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setPassBusy('');
    }
  };

  const addPhoto = async (b: Blob) => {
    const id = await putImage(p.id, b);
    const next = { ...p, images: [...p.images, id] };
    setP(next);
    setBusy('AI 转写题目…');
    setErr('');
    try {
      const r = await transcribeStem([b]);
      setP((cur) => (cur ? { ...cur, text: [cur.text.trim(), r.stem].filter(Boolean).join('\n\n') } : cur));
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy('');
    }
  };

  const save = async (andWrite: boolean) => {
    await db.essayPrompts.put({ ...p, title: p.title.trim(), text: p.text.trim() });
    if (andWrite) go(`essay/${await startEssay(p)}`);
    else go('essays');
  };

  return (
    <div className="page">
      <h1>{arg.startsWith('new') ? '新作文题' : '编辑作文题'}</h1>
      <Card>
        <div className="row wrap">
          <div className="seg">
            {(['语文', '英语'] as EssaySubject[]).map((s) => (
              <button key={s} className={p.subject === s ? 'on' : ''} onClick={() => set({ subject: s, task: ESSAY_TASKS[s][0], tags: [] })}>
                {s}
              </button>
            ))}
          </div>
          <div className="seg">
            {ESSAY_TASKS[p.subject].map((t) => (
              <button key={t} className={p.task === t ? 'on' : ''} onClick={() => set({ task: t, tags: [] })}>
                {t}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label>标题（自己起个名字，方便找）</label>
          <input value={p.title} onChange={(e) => set({ title: e.target.value })} placeholder={p.subject === '语文' ? '如：2024 新课标 I 卷「AI 与问题」' : '如：邀请外教参加中秋活动'} />
        </div>
        <div className="field">
          <div className="row wrap" style={{ justifyContent: 'space-between' }}>
            <label>材料、题干、要求</label>
            <label className="btn small">
              📷 拍题目
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) setCrop(await compressImage(f));
                }}
              />
            </label>
          </div>
          <textarea rows={p.task === '读后续写' ? 4 : 8} value={p.text} onChange={(e) => set({ text: e.target.value })} placeholder={p.task === '读后续写' ? '题目要求（如：阅读下面材料，根据其内容和所给段落开头语续写两段…）' : '可以拍照让 AI 转写，也可以直接输入'} />
          {busy && <p className="muted small">{busy}</p>}
          {err && <p className="err">{err}</p>}
          {p.images.length > 0 && (
            <div className="thumbs">
              {p.images.map((id) => (
                <Thumb key={id} id={id} onRemove={() => set({ images: p.images.filter((x) => x !== id) })} />
              ))}
            </div>
          )}
        </div>
      </Card>
      {p.task === '读后续写' && (
        <Card title="读后续写：原文和段首句">
          <p className="muted small">批改时 AI 会对照原文和两句段首句，专门看情节衔接、伏笔呼应、动作与情绪描写。</p>
          <div className="field">
            <div className="row wrap" style={{ justifyContent: 'space-between' }}>
              <label>阅读原文</label>
              <label className="btn small">
                📷 拍原文（可多张）
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    const fs = [...(e.target.files || [])];
                    e.target.value = '';
                    if (fs.length) addPassage(fs);
                  }}
                />
              </label>
            </div>
            <textarea rows={10} value={p.passage || ''} onChange={(e) => set({ passage: e.target.value })} placeholder="拍照转写，或者直接粘贴原文" aria-label="阅读原文" lang="en" />
          </div>
          {[0, 1].map((i) => (
            <div className="field" key={i}>
              <label>第 {i + 1} 段段首句</label>
              <input
                value={p.openers?.[i] || ''}
                onChange={(e) => {
                  const o = [...(p.openers || ['', ''])];
                  o[i] = e.target.value;
                  set({ openers: o });
                }}
                placeholder={i === 0 ? 'Paragraph 1: …' : 'Paragraph 2: …'}
                aria-label={`第 ${i + 1} 段段首句`}
                lang="en"
              />
            </div>
          ))}
          {passBusy && <p className="muted small">{passBusy}</p>}
        </Card>
      )}
      <Card title="标签">
        {TAG_SUGGEST[p.task].map((g) => (
          <div key={g.label} className="cause-g">
            <span className="muted small">{g.label}</span>
            <div className="row wrap">
              {g.tags.map((t) => (
                <button key={t} className={`chip ${p.tags.includes(t) ? 'on' : ''}`} onClick={() => toggleTag(t)}>
                  {t}
                </button>
              ))}
            </div>
          </div>
        ))}
        <form
          className="row wrap"
          onSubmit={(e) => {
            e.preventDefault();
            const t = tagInput.trim();
            if (t && !p.tags.includes(t)) set({ tags: [...p.tags, t] });
            setTagInput('');
          }}
        >
          <input value={tagInput} onChange={(e) => setTagInput(e.target.value)} placeholder="自定义标签" style={{ width: 200 }} />
          <button type="submit" disabled={!tagInput.trim()}>
            添加
          </button>
          {p.tags
            .filter((t) => !TAG_SUGGEST[p.task].some((g) => g.tags.includes(t)))
            .map((t) => (
              <button key={t} type="button" className="chip on" onClick={() => toggleTag(t)}>
                {t} ×
              </button>
            ))}
        </form>
      </Card>
      <div className="sticky-actions row wrap">
        <button className="primary" disabled={!p.text.trim() && !p.title.trim()} onClick={() => save(true)}>
          保存，开始写这道题
        </button>
        <button disabled={!p.text.trim() && !p.title.trim()} onClick={() => save(false)}>
          只保存
        </button>
        {!arg.startsWith('new') && (
          <button
            className="ghost danger"
            onClick={async () => {
              const n = await db.essays.where('promptId').equals(p.id).count();
              if (!confirm(n ? `这道题下有 ${n} 篇作文，会一起删除。确定？` : '删除这道作文题？')) return;
              const ids = (await db.essays.where('promptId').equals(p.id).toArray()).map((e) => e.id);
              await db.transaction('rw', db.essays, db.essayPrompts, db.images, async () => {
                await db.essays.bulkDelete(ids);
                await db.images.where('mistakeId').anyOf([p.id, ...ids]).delete();
                await db.essayPrompts.delete(p.id);
              });
              go('essays');
            }}
          >
            删除
          </button>
        )}
      </div>
      {crop && (
        <PhotoCropper
          src={crop}
          title="裁剪：只留作文题"
          onCancel={() => setCrop(null)}
          onDone={(b) => {
            setCrop(null);
            addPhoto(b);
          }}
        />
      )}
    </div>
  );
}
