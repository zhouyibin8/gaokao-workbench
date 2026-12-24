/**
 * 单词复习（SPEC 6.2）：四种方式——看词说义（自评）、看义拼写、原句挖空、搭配挖空（打字自动判）。
 * 一词多义按义项分别复习；自评多一档「认识，但不够熟练」；拼错了标出错因（漏字母、顺序、双写…）。
 * 默认按熟练度自动选方式，也可以手动切换。
 */
import { useEffect, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { applyVocabReview, cloze, collocationCloze, dueSense, dueVocab, modeFor, pickNewContext, rareSenseOf, senseTracks, speak, spellError, spellingOk, wantsNewContext } from '../lib/dict';
import { textbookExamples } from '../lib/textbook';
import ScratchBoard from '../ui/ScratchBoard';
import TracePad from '../ui/TracePad';
import { loadSettings } from '../lib/settings';
import { VOCAB_MODES, type VocabEntry, type VocabMode, type VocabRating } from '../lib/types';

/** 打字题答对但用了这么久，默认建议「认识但慢」 */
const SLOW_SECONDS = 15;

function Item({ e, onDone }: { e: VocabEntry; onDone: () => void }) {
  // 按词义收藏：这次考哪个意思（到期最早的那个）
  const target = dueSense(e);
  const multi = senseTracks(e).length > 1;
  const auto = modeFor(e, target.step);
  const [mode, setMode] = useState<VocabMode>(auto);
  const [typing, setTyping] = useState(false);
  const [inked, setInked] = useState(false);
  const [shown, setShown] = useState(false);
  const [input, setInput] = useState('');
  const [result, setResult] = useState<boolean | null>(null);
  const [secs, setSecs] = useState(0);
  /** 拼错之后要描 3 遍才能下一个 */
  const [traced, setTraced] = useState(false);
  const t0 = useRef(Date.now());
  /** 熟词生义：考这句里的意思，不考最常见的意思 */
  const rare = multi ? null : rareSenseOf(e);
  const senseCtx = multi ? e.contexts.find((c) => (c.sense ?? 0) === target.sense && cloze(c.sentence, c.form)) : undefined;
  const ctx = senseCtx || (rare?.ctx && cloze(rare.ctx.sentence, rare.ctx.form) ? rare.ctx : undefined) || (multi ? undefined : e.contexts.find((c) => cloze(c.sentence, c.form)));
  /** 看词说义时给的那句话（考哪个意思就给那个意思的原句） */
  const cueCtx = multi ? e.contexts.find((c) => (c.sense ?? 0) === target.sense) : rare?.ctx;
  const focusSense = multi ? target.sense : rare?.sense;
  // 多语境轮换：收词满 7 天，挖空换成课本里的另一句（熟词生义、多义词仍考原句里那个意思）
  const [fresh, setFresh] = useState<ReturnType<typeof pickNewContext>>(null);
  useEffect(() => {
    if (rare || multi || !wantsNewContext(e)) return;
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
  const cc = collocationCloze(e);
  const usable = (m: VocabMode) => (m === '原句挖空' ? !!cz : m === '搭配挖空' ? !!cc : true);
  const answer = mode === '看义拼写' ? e.card.lemma : mode === '搭配挖空' ? cc?.answer || '' : cz?.answer || '';
  const forms = [e.card.lemma, ...Object.values(e.card.forms || {})].filter((f) => f.toLowerCase() !== answer.toLowerCase());
  const err = result === false && mode !== '搭配挖空' ? spellError(input, answer, forms) : null;

  const record = async (correct: boolean, rating?: VocabRating) => {
    const cur = await db.vocab.get(e.lemma);
    const typed = mode !== '看词说义' && typing ? input.trim() : undefined;
    if (cur) await db.vocab.put(applyVocabReview(cur, mode, correct, Date.now(), rating, { sense: target.sense, err: err?.kind, typed: correct ? undefined : typed, answer: correct ? undefined : answer }));
    onDone();
  };
  const check = () => {
    const ok = mode === '原句挖空' ? spellingOk(input, cz!.answer) || spellingOk(input, e.card.lemma) : spellingOk(input, answer);
    setResult(ok);
    setSecs(Math.round((Date.now() - t0.current) / 1000));
    if (ok) speak(mode === '搭配挖空' ? cc!.phrase : e.card.lemma, 'uk');
  };
  const zh = (
    <ol className="dict-senses">
      {e.card.senses.slice(0, Math.max(4, (focusSense ?? 0) + 1)).map((x, i) => (
        <li key={i} className={focusSense === i ? 'on' : ''}>
          <span className="pos">{x.pos}</span> {x.zh}
        </li>
      ))}
    </ol>
  );
  const slowHint = result && secs >= SLOW_SECONDS;

  const writingBoard = (
    <fieldset className="vocab-writing-board" hidden={typing} disabled={shown}
      style={shown ? { pointerEvents: 'none' } : undefined}>
      <ScratchBoard key={mode} height="clamp(220px, 44dvh, 460px)" onInk={setInked} />
    </fieldset>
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
                if (m !== mode) {
                  setTyping(false);
                  setInked(false);
                }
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
      {multi && (
        <p className="small" style={{ margin: '8px 0 0' }}>
          <span className="badge info">一词多义</span> 你收了这个词的 {senseTracks(e).length} 个意思，这次考第 {target.sense + 1} 个
          {mode === '看义拼写' ? `：${e.card.senses[target.sense]?.zh || ''}` : ''}
        </p>
      )}

      {mode === '看词说义' && (
        <div className="vr">
          <div className="vr-word">
            {e.card.lemma}
            <button className="chip" onClick={() => speak(e.card.lemma, 'uk')}>
              🔊
            </button>
          </div>
          {e.card.phonetic?.uk && <p className="muted">/{e.card.phonetic.uk}/</p>}
          {cueCtx ? (
            <>
              <p className="small">
                {rare && <span className="badge rare-sense">熟词生义</span>} 在这句话里是什么意思？
              </p>
              <blockquote className="dict-ctx">{cueCtx.sentence}</blockquote>
            </>
          ) : multi ? (
            <p className="small">
              说出它作 <b>{e.card.senses[target.sense]?.pos}</b> 的那个意思
            </p>
          ) : null}
          {writingBoard}
          {!shown ? (
            <div className="row wrap">
              <button className="primary" disabled={!inked} onClick={() => setShown(true)}>写好了，看释义</button>
              <button className="ghost" onClick={() => setShown(true)}>直接看释义</button>
            </div>
          ) : (
            <>
              {zh}
              {!cueCtx && e.contexts[0] && <blockquote className="dict-ctx">{e.contexts[0].sentence}</blockquote>}
              <div className="row wrap">
                <span className="muted">我刚才：</span>
                <button className="primary" onClick={() => record(true, '会')} title="马上就想到">
                  会
                </button>
                <button onClick={() => record(true, '慢')} title="想得起来，但反应慢、要想一会儿">
                  认识，但不够熟练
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
          {mode === '看义拼写' ? (
            zh
          ) : mode === '搭配挖空' ? (
            <>
              <blockquote className="dict-ctx vr-cloze">{cc?.text}</blockquote>
              <p className="muted small">固定搭配：{cc?.zh}（按顺序填写介词或小词）</p>
            </>
          ) : (
            <blockquote className="dict-ctx vr-cloze">{cz?.text}</blockquote>
          )}
          {mode === '原句挖空' && fresh && <p className="muted small">🔄 换了个新句子（课本里的），看看换个语境还认不认得。</p>}
          {mode === '原句挖空' && <p className="muted small">提示：{e.card.senses[ctx?.sense ?? target.sense]?.zh || e.card.senses[0]?.zh}（首字母已给出，写句子里该用的形式）</p>}
          {writingBoard}
          {result === null && !shown && (
            <div className="row wrap">
              {!typing && <button className="primary" disabled={!inked} onClick={() => setShown(true)}>写好了，核对答案</button>}
              {!typing && <button className="ghost" onClick={() => setShown(true)}>想不起来，看答案</button>}
              <button className="ghost" onClick={() => setTyping(!typing)}>{typing ? '改用手写' : '改用打字'}</button>
            </div>
          )}
          {!typing && shown && (
            <div className="okbox">
              <p>参考答案 <b>{mode === '搭配挖空' ? cc?.phrase : answer}</b></p>
              {mode === '原句挖空' && <p>{fresh?.sentence || ctx?.sentence}</p>}
              <div className="row wrap">
                <button className="primary" disabled={!inked} onClick={() => record(true)}>写对了</button>
                <button disabled={!inked} onClick={() => record(true, '慢')}>对了，但不够熟练</button>
                <button onClick={() => record(false)}>写错或没写出</button>
              </div>
            </div>
          )}
          {typing && (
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
              placeholder={mode === '看义拼写' ? '拼写这个词' : '填空'}
              aria-label="作答"
            />
            {result === null && (
              <button type="submit" className="primary" disabled={!input.trim()}>
                确定
              </button>
            )}
          </form>
          )}
          {result !== null && (
            <div className={result ? 'okbox' : 'warnbox'}>
              {result ? '✓ 对了' : '✗ 不对'}：<b>{mode === '搭配挖空' ? cc!.phrase : answer}</b>
              {mode !== '搭配挖空' && e.card.phonetic?.uk && <span className="muted"> /{e.card.phonetic.uk}/</span>}
              {mode === '原句挖空' && <div className="small">{fresh?.sentence || ctx?.sentence}</div>}
              {err && (
                <div className="small spell-err">
                  拼写错因：<b>{err.kind}</b>
                  {err.detail ? ` · ${err.detail}` : ''}
                </div>
              )}
            </div>
          )}
          {result === false && !traced && <TracePad word={answer} onDone={() => setTraced(true)} />}
          {result !== null && (
            <div className="row wrap">
              <button className={slowHint ? '' : 'primary'} disabled={result === false && !traced} onClick={() => record(result)}>
                下一个
              </button>
              {result && (
                <button className={slowHint ? 'primary' : ''} onClick={() => record(true, '慢')} title="写对了，但想了很久">
                  对了，但不够熟练
                </button>
              )}
              {slowHint && <span className="muted small">用了 {secs} 秒，算「不够熟练」会早点再考</span>}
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
        {e.level} · 第 {target.step + 1} 轮 · 用时 {Math.round((Date.now() - t0.current) / 1000)} 秒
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
