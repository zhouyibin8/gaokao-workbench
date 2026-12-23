/**
 * 课本词表：8 个版本高中英语书后单词表合并 + 课本词频（人教版和全部版本）。
 * 点词出查词卡片（可以加入单词本）；可以导出 CSV。
 */
import { useEffect, useMemo, useState } from 'react';
import { Badge, Card } from '../components';
import { FUNCTION_WORDS, isNoiseWord, loadTbVocab, locLabel, pepLocs, TB_HIDDEN_KEY, toCSV, type TbVocab, type TbWord } from '../lib/tbvocab';
import { db } from '../lib/db';
import { levels } from '../lib/dict';
import type { VocabLevel } from '../lib/types';
import { DictSheet } from '../ui/Lookup';

type Sort = 'nv' | 'pep' | 'all' | 'az';

/** 单词表里默认隐藏的：虚词、语法术语、初中词、缩写（只隐藏单个词，短语都留着） */
function isEasyListWord(w: string, lv: Map<string, VocabLevel> | null): boolean {
  if (w.includes(' ')) return false;
  const l = w.toLowerCase();
  return FUNCTION_WORDS.has(l) || l.length < 2 || l.includes("'") || lv?.get(l) === '初中';
}

function HideButton({ word, restoring, hidden, save }: { word: string; restoring: boolean; hidden: Set<string>; save: (h: Set<string>) => void }) {
  return (
    <button
      className="ghost small"
      title={restoring ? '恢复' : '我会了，隐藏'}
      aria-label={restoring ? `恢复 ${word}` : `隐藏 ${word}`}
      onClick={(e) => {
        e.stopPropagation();
        const h = new Set(hidden);
        if (restoring) h.delete(word);
        else h.add(word);
        save(h);
      }}
    >
      {restoring ? '恢复' : '×'}
    </button>
  );
}

function HideControls({ hideEasy, setHideEasy, hidden, showHidden, setShowHidden, back, label }: { label: string; hideEasy: boolean; setHideEasy: (v: boolean) => void; hidden: Set<string>; showHidden: boolean; setShowHidden: (v: boolean) => void; back: string }) {
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={hideEasy} onChange={(e) => setHideEasy(e.target.checked)} /> {label}
      </label>
      {hidden.size > 0 && (
        <button className={`ghost small ${showHidden ? 'on' : ''}`} onClick={() => setShowHidden(!showHidden)}>
          {showHidden ? back : `我隐藏的词（${hidden.size}）`}
        </button>
      )}
    </>
  );
}
const PAGE = 150;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function TbVocabPage() {
  const [t, setT] = useState<TbVocab | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<'lists' | 'freq'>('lists');
  const [ver, setVer] = useState(0); // 默认人教版
  const [book, setBook] = useState(-1);
  const [unit, setUnit] = useState('');
  const [minV, setMinV] = useState(1);
  const [kind, setKind] = useState<'all' | 'word' | 'phrase'>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('nv');
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [freqOnlyMissing, setFreqOnlyMissing] = useState(false);
  /** 默认隐藏虚词和初中词（数据不删） */
  const [hideEasy, setHideEasy] = useState(true);
  /** 自己隐藏的词（存本机 kv，可以恢复） */
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [showHidden, setShowHidden] = useState(false);
  const [lv, setLv] = useState<Map<string, VocabLevel> | null>(null);
  useEffect(() => {
    levels().then(setLv);
    db.kv.get(TB_HIDDEN_KEY).then((r) => setHidden(new Set((r?.value as string[]) || [])));
  }, []);
  const saveHidden = (h: Set<string>) => {
    setHidden(h);
    if (!h.size) setShowHidden(false);
    db.kv.put({ key: TB_HIDDEN_KEY, value: [...h] });
  };

  useEffect(() => {
    loadTbVocab().then(setT, (e) => setErr(String(e)));
  }, []);
  useEffect(() => setShown(PAGE), [ver, book, unit, minV, kind, q, sort, tab, freqOnlyMissing, hideEasy, showHidden]);

  const units = useMemo(() => {
    if (!t || ver < 0 || book < 0) return [];
    const s = new Set<string>();
    for (const w of t.words) for (const l of w.locs) if (l.v === ver && l.b === book && l.u) s.add(l.u);
    return [...s].sort((a, b) => (a === 'W' ? -1 : b === 'W' ? 1 : Number(a) - Number(b)));
  }, [t, ver, book]);

  const list = useMemo(() => {
    if (!t) return [];
    const qq = q.trim().toLowerCase();
    const xs = t.words.filter((w) => {
      if (showHidden) return hidden.has(w.w) && (!qq || w.w.toLowerCase().includes(qq));
      if (hidden.has(w.w)) return false;
      if (hideEasy && isEasyListWord(w.w, lv)) return false;
      if (w.nv < minV) return false;
      if (kind === 'word' && w.w.includes(' ')) return false;
      if (kind === 'phrase' && !w.w.includes(' ')) return false;
      if (qq && !w.w.toLowerCase().includes(qq)) return false;
      if (ver >= 0 && !w.locs.some((l) => l.v === ver && (book < 0 || l.b === book) && (!unit || l.u === unit))) return false;
      if (ver < 0 && book >= 0 && !w.locs.some((l) => l.b === book)) return false;
      return true;
    });
    const cmp: Record<Sort, (a: TbWord, b: TbWord) => number> = {
      nv: (a, b) => b.nv - a.nv || b.all - a.all,
      pep: (a, b) => b.pep - a.pep || b.all - a.all,
      all: (a, b) => b.all - a.all,
      az: (a, b) => a.w.localeCompare(b.w),
    };
    return xs.sort(cmp[sort]);
  }, [t, ver, book, unit, minV, kind, q, sort, hideEasy, hidden, showHidden, lv]);

  const freq = useMemo(() => {
    if (!t) return [];
    const qq = q.trim().toLowerCase();
    return t.textTop
      .map(([l, pep, all], i) => ({ l, pep, all, rank: i + 1, e: t.byWord.get(l) }))
      .filter((x) => {
        if (qq && !x.l.includes(qq)) return false;
        if (showHidden) return hidden.has(x.l);
        if (hidden.has(x.l)) return false;
        if (freqOnlyMissing && x.e) return false;
        if (hideEasy && (FUNCTION_WORDS.has(x.l) || lv?.get(x.l) === '初中' || x.l.length < 2 || x.l.includes("'") || (lv && isNoiseWord(x.l, !!x.e, lv.has(x.l))))) return false;
        return true;
      });
  }, [t, q, freqOnlyMissing, hideEasy, hidden, showHidden, lv]);

  if (err) return <p className="err">{err}</p>;
  if (!t) return <p className="muted">加载课本词表…</p>;
  const verName = ver >= 0 ? t.versions[ver] : '全部版本';

  return (
    <div className="page">
      <h1>课本词表</h1>
      <p className="muted small">
        {t.versions.length} 个版本高中英语课本（2019 新课标）书后单词表合并，共 {t.words.length} 个词和短语；词频按词元统计（went 算 go），人教版课本共{' '}
        {(t.tokens['人教版'] / 10000).toFixed(1)} 万词、全部版本 {(Object.values(t.tokens).reduce((a, b) => a + b, 0) / 10000).toFixed(0)} 万词。点词查词，可以加入单词本。
      </p>
      <div className="seg">
        <button className={tab === 'lists' ? 'on' : ''} onClick={() => { setTab('lists'); setShowHidden(false); }}>
          合并单词表
        </button>
        <button className={tab === 'freq' ? 'on' : ''} onClick={() => { setTab('freq'); setShowHidden(false); }}>
          课本高频词
        </button>
      </div>

      {tab === 'lists' && (
        <Card>
          <p className="muted small">默认隐藏虚词和初中词（短语都保留）；已经会的点「×」隐藏（只存在这台 iPad 上，和「课本高频词」共用，可以恢复）。</p>
          <div className="row wrap tbv-filters">
            <select value={ver} onChange={(e) => { setVer(Number(e.target.value)); setUnit(''); }} aria-label="版本">
              <option value={-1}>全部版本</option>
              {t.versions.map((v, i) => (
                <option key={v} value={i}>{v}</option>
              ))}
            </select>
            <select value={book} onChange={(e) => { setBook(Number(e.target.value)); setUnit(''); }} aria-label="册">
              <option value={-1}>全部册</option>
              {t.books.map((b, i) => (
                <option key={b} value={i}>{b}</option>
              ))}
            </select>
            {units.length > 0 && (
              <select value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="单元">
                <option value="">全部单元</option>
                {units.map((u) => (
                  <option key={u} value={u}>{u === 'W' ? 'Welcome Unit' : `Unit ${u}`}</option>
                ))}
              </select>
            )}
            <select value={minV} onChange={(e) => setMinV(Number(e.target.value))} aria-label="至少几个版本">
              {t.versions.map((_, i) => (
                <option key={i} value={i + 1}>{i === 0 ? '任意版本' : `≥ ${i + 1} 个版本都有`}</option>
              ))}
            </select>
            <div className="seg">
              {(['all', 'word', 'phrase'] as const).map((k) => (
                <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
                  {k === 'all' ? '全部' : k === 'word' ? '单词' : '短语'}
                </button>
              ))}
            </div>
          </div>
          <div className="row wrap tbv-filters">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索" style={{ width: 180 }} autoCapitalize="off" autoCorrect="off" spellCheck={false} data-noink />
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="排序">
              <option value="nv">按版本数（越多越核心）</option>
              <option value="pep">按人教版课本词频</option>
              <option value="all">按全部版本课本词频</option>
              <option value="az">按字母</option>
            </select>
            <HideControls hideEasy={hideEasy} setHideEasy={setHideEasy} hidden={hidden} showHidden={showHidden} setShowHidden={setShowHidden} back="回到单词表" label="隐藏 the / a 这类虚词、初中词和语法术语" />
            <span className="muted small">
              {showHidden ? `我隐藏的词：${list.length} 个` : `${verName}：${list.length} 个`}
            </span>
            <button className="small" onClick={() => download(`课本词表-${verName}.csv`, toCSV(t, list))} disabled={!list.length}>
              导出 CSV
            </button>
          </div>
          <div className="tbl-wrap">
            <table className="tbl tbv">
              <thead>
                <tr>
                  <th>单词 / 短语</th>
                  <th title="出现在几个版本的单词表">版本数</th>
                  <th>人教词频</th>
                  <th>全部词频</th>
                  <th>人教版位置</th>
                  <th>其他版本</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, shown).map((w) => (
                  <tr key={w.w} onClick={() => setOpen(w.w)}>
                    <td className="tbv-w">{w.w}</td>
                    <td>
                      <Badge tone={w.nv >= 6 ? 'ok' : w.nv >= 3 ? 'info' : 'neutral'}>{w.nv}</Badge>
                    </td>
                    <td>{w.pep}</td>
                    <td>{w.all}</td>
                    <td className="small">{pepLocs(t, w).join(' ') || <span className="muted">—</span>}</td>
                    <td className="small muted">
                      {w.locs
                        .filter((l) => l.v !== 0)
                        .map((l) => locLabel(t, l))
                        .join(' · ')}
                    </td>
                    <td>
                      <HideButton word={w.w} restoring={showHidden} hidden={hidden} save={saveHidden} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown < list.length && (
            <button onClick={() => setShown(shown + PAGE * 2)}>
              显示更多（还有 {list.length - shown} 个）
            </button>
          )}
        </Card>
      )}

      {tab === 'freq' && (
        <Card>
          <p className="muted small">全部版本课本正文里出现最多的词（词元，前 6000），单词表所在的页不计。可以用来挑「课本里反复出现、但还不熟」的词。已经会的点「×」隐藏（只存在这台 iPad 上，可以恢复）。</p>
          <div className="row wrap tbv-filters">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索" style={{ width: 180 }} autoCapitalize="off" autoCorrect="off" spellCheck={false} data-noink />
            <label className="check">
              <input type="checkbox" checked={freqOnlyMissing} onChange={(e) => setFreqOnlyMissing(e.target.checked)} /> 只看不在高中单词表里的
            </label>
            <HideControls hideEasy={hideEasy} setHideEasy={setHideEasy} hidden={hidden} showHidden={showHidden} setShowHidden={setShowHidden} back="回到高频词" label="隐藏 the / a 这类虚词、初中词、语法术语和人名" />
            <span className="muted small">共 {freq.length} 个</span>
          </div>
          <div className="tbl-wrap">
            <table className="tbl tbv">
              <thead>
                <tr>
                  <th>排名</th>
                  <th>词</th>
                  <th>人教词频</th>
                  <th>全部词频</th>
                  <th>单词表</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {freq.slice(0, shown).map((x) => (
                  <tr key={x.l} onClick={() => setOpen(x.l)}>
                    <td className="muted">{x.rank}</td>
                    <td className="tbv-w">{x.l}</td>
                    <td>{x.pep}</td>
                    <td>{x.all}</td>
                    <td className="small">{x.e ? `${x.e.nv} 个版本${pepLocs(t, x.e).length ? ' · 人教 ' + pepLocs(t, x.e).join(' ') : ''}` : <span className="muted">—</span>}</td>
                    <td>
                      <HideButton word={x.l} restoring={showHidden} hidden={hidden} save={saveHidden} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown < freq.length && (
            <button onClick={() => setShown(shown + PAGE * 2)}>
              显示更多（还有 {freq.length - shown} 个）
            </button>
          )}
        </Card>
      )}

      <Card title="各册单词表收录数">
        <div className="tbl-wrap">
          <table className="tbl small">
            <thead>
              <tr>
                <th>版本</th>
                {t.books.map((b) => (
                  <th key={b}>{b}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.versions.map((v) => (
                <tr key={v}>
                  <td>{v}</td>
                  {t.books.map((b) => (
                    <td key={b}>{t.bookCounts[`${v} ${b}`] ?? '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">数据来自各版本课本 PDF 的书后单词表（扫描版用 OCR 识别），只含词、位置和次数。个别词条可能识别有误，以课本为准。</p>
      </Card>
      {open && <DictSheet word={open} sentence="" source="课本词表" onClose={() => setOpen(null)} />}
    </div>
  );
}
