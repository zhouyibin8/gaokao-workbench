/**
 * 单词复习（SPEC 6.2）：三种方式——看词说义（自评）、看义拼写（自动判）、原句挖空（自动判）。
 * 默认按熟练度自动选方式，也可以手动切换。
 */
import { useEffect, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { applyVocabReview, cloze, dueVocab, modeFor, pickNewContext, rareSenseOf, speak, spellingOk, wantsNewContext } from '../lib/dict';
import { textbookExamples } from '../lib/textbook';
import TracePad from '../ui/TracePad';
import { loadSettings } from '../lib/settings';
import { VOCAB_MODES, type SelfRating, type VocabEntry, type VocabMode } from '../lib/types';

function Item({ e, onDone }: { e: VocabEntry; onDone: () => void }) {
  const auto = modeFor(e);
  const [mode, setMode] = useState<VocabMode>(auto);
  const [shown, setShown] = useState(false);
  const [input, setInput] = useState('');
  const [result, setResult] = useState<boolean | null>(null);
  /** 拼错之后要描 3 遍才能下一个 */
  const [traced, setTraced] = useState(false);
  const t0 = useRef(Date.now());
  /** 熟词生义：考这句里的意思，不考最常见的意思 */
  const rare = rareSenseOf(e);
  const ctx = (rare?.ctx && cloze(rare.ctx.sentence, rare.ctx.form) ? rare.ctx : undefined) || e.contexts.find((c) => cloze(c.sentence, c.form));
  // 多语境轮换：收词满 7 天，挖空换成课本里的另一句（熟词生义仍考原句里那个意思）
  const [fresh, setFresh] = useState<ReturnType<typeof pickNewContext>>(null);
  useEffect(() => {
    if (rare || !wantsNewContext(e)) return;
    let alive = true;
    const forms = [e.card.lemma, ...Object.values(e.card.forms || {})];
    textbookExamples(e.card.isPhrase ? [e.card.lemma] : forms, 6)
      .then((ex) => alive && setFresh(pickNewContext(e, ex.map((x) => x.sentence))))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [e.lemma]); // eslint-disable-line react-hooks/exhaustive-deps
  const cz = fresh || (ctx ? cloze(ctx.sentence, ctx.form) : null);
  const usable = (m: VocabMode) => m !== '原句挖空' || !!cz;

  const record = async (correct: boolean, rating?: SelfRating) => {
    const cur = await db.vocab.get(e.lemma);
    if (cur) await db.vocab.put(applyVocabReview(cur, mode, correct, Date.now(), rating));
    onDone();
  };
  const check = () => {
    const ok = mode === '看义拼写' ? spellingOk(input, e.card.lemma) : spellingOk(input, cz!.answer) || spellingOk(input, e.card.lemma);
    setResult(ok);
    if (ok) speak(e.card.lemma, 'uk');
  };
  const zh = (
    <ol className="dict-senses">
      {e.card.senses.slice(0, 4).map((x, i) => (
        <li key={i} className={rare && rare.sense === i ? 'on' : ''}>
          <span className="pos">{x.pos}</span> {x.zh}
        </li>
      ))}
    </ol>
  );

  return (
    <Card>
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <div className="seg">
          {VOCAB_MODES.map((m) => (
            <button
              key={m}
              className={mode === m ? 'on' : ''}
              disabled={!usable(m) || result !== null || shown}
              onClick={() => {
                setMode(m);
                setInput('');
              }}
            >
              {m}
            </button>
          ))}
        </div>
        <span className="muted small">{mode === auto ? '自动选的方式' : '手动切换'}</span>
      </div>

      {mode === '看词说义' && (
        <div className="vr">
          <div className="vr-word">
            {e.card.lemma}
            <button className="chip" onClick={() => speak(e.card.lemma, 'uk')}>
              🔊
            </button>
          </div>
          {e.card.phonetic?.uk && <p className="muted">/{e.card.phonetic.uk}/</p>}
          {rare?.ctx && (
            <>
              <p className="small">
                <span className="badge rare-sense">熟词生义</span> 在这句话里是什么意思？
              </p>
              <blockquote className="dict-ctx">{rare.ctx.sentence}</blockquote>
            </>
          )}
          {!shown ? (
            <button className="primary" onClick={() => setShown(true)}>
              想好了，看释义
            </button>
          ) : (
            <>
              {zh}
              {!rare?.ctx && e.contexts[0] && <blockquote className="dict-ctx">{e.contexts[0].sentence}</blockquote>}
              <div className="row wrap">
                <span className="muted">我刚才：</span>
                <button className="primary" onClick={() => record(true, '会')}>
                  会
                </button>
                <button onClick={() => record(true, '半会')}>半会</button>
                <button className="danger" onClick={() => record(false, '不会')}>
                  不会
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {mode !== '看词说义' && (
        <div className="vr">
          {mode === '看义拼写' ? zh : <blockquote className="dict-ctx vr-cloze">{cz?.text}</blockquote>}
          {mode === '原句挖空' && fresh && <p className="muted small">🔄 换了个新句子（课本里的），看看换个语境还认不认得。</p>}
          {mode === '原句挖空' && <p className="muted small">提示：{e.card.senses[ctx?.sense ?? 0]?.zh || e.card.senses[0]?.zh}（首字母已给出，写句子里该用的形式）</p>}
          <form
            className="row wrap"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (result === null && input.trim()) check();
            }}
          >
            <input
              className="vr-input"
              value={input}
              onChange={(ev) => setInput(ev.target.value)}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="off"
              autoFocus
              disabled={result !== null}
              placeholder={mode === '看义拼写' ? '拼写这个词（可以用 Pencil 直接在框里写）' : '填空（可以用 Pencil 直接写）'}
              data-scribble
            />
            {result === null && (
              <button type="submit" className="primary" disabled={!input.trim()}>
                确定
              </button>
            )}
          </form>
          {result !== null && (
            <div className={result ? 'okbox' : 'warnbox'}>
              {result ? '✓ 对了' : '✗ 不对'}：<b>{mode === '原句挖空' ? cz!.answer : e.card.lemma}</b>
              {e.card.phonetic?.uk && <span className="muted"> /{e.card.phonetic.uk}/</span>}
              {mode === '原句挖空' && <div className="small">{ctx?.sentence}</div>}
            </div>
          )}
          {result === false && !traced && <TracePad word={mode === '原句挖空' ? cz!.answer : e.card.lemma} onDone={() => setTraced(true)} />}
          {result !== null && (
            <div className="row wrap">
              <button className="primary" disabled={result === false && !traced} onClick={() => record(result)}>
                下一个
              </button>
              {result === false && !traced && <span className="muted small">先描 3 遍再下一个</span>}
              {!result && (
                <button className="ghost small" onClick={() => record(true, '半会')}>
                  其实是手滑（不算错）
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <p className="muted small" style={{ marginBottom: 0 }}>
        {e.level} · 第 {e.srs.step + 1} 轮 · 用时 {Math.round((Date.now() - t0.current) / 1000)} 秒
      </p>
    </Card>
  );
}

export default function VocabReviewPage({ go }: { go: (r: string) => void }) {
  const [ids, setIds] = useState<string[] | null>(null);
  const [i, setI] = useState(0);
  const [cur, setCur] = useState<VocabEntry | null>(null);
  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      const q = dueVocab(await db.vocab.toArray(), Date.now(), s.dailyVocabCap ?? 30);
      setIds(q.queue.map((e) => e.lemma));
    })();
  }, []);
  useEffect(() => {
    if (ids && i < ids.length) db.vocab.get(ids[i]).then((e) => setCur(e || null));
  }, [ids, i]);
  if (!ids) return <p className="muted">加载中…</p>;
  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>单词复习</h1>
        <Badge tone="info">
          {Math.min(i + 1, ids.length)} / {ids.length}
        </Badge>
      </div>
      {i >= ids.length ? (
        <Card>
          <p>今天的单词复习完成 🎉</p>
          <button onClick={() => go('vocab')}>回单词本</button>
        </Card>
      ) : (
        cur && cur.lemma === ids[i] && <Item key={cur.lemma} e={cur} onDone={() => setI((n) => n + 1)} />
      )}
    </div>
  );
}
