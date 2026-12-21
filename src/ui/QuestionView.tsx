/**
 * 错题自动排版：题干（Markdown + KaTeX）、[图N] 换成对应图片、选项按长度自动排成 4/2/1 列。
 * 屏幕和打印共用同一套版式。
 */
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import remarkGfm from 'remark-gfm';
import rehypeKatex from 'rehype-katex';
import 'katex/contrib/mhchem';
import { useImageURL } from '../lib/mistakes';

const FIG_RE = /\[图\s*(\d+)\]/g;

function Figure({ id, n }: { id?: string; n: number }) {
  const url = useImageURL(id);
  if (!id) return <span className="fig-missing">[图{n}]</span>;
  return url ? <img className="fig" src={url} alt={`图${n}`} /> : <span className="fig-loading" />;
}

export function FigMd({ text, figures = [], inline = false }: { text: string; figures?: string[]; inline?: boolean }) {
  const md = text.replace(FIG_RE, (_, n) => `![图${n}](fig:${n})`);
  return (
    <div className={inline ? 'md md-inline' : 'md'}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
        urlTransform={(u) => u}
        components={{
          img: ({ src, alt }) => {
            const m = typeof src === 'string' ? src.match(/^fig:(\d+)$/) : null;
            if (!m) return <img src={typeof src === 'string' ? src : undefined} alt={alt || ''} />;
            const n = Number(m[1]);
            return <Figure id={figures[n - 1]} n={n} />;
          },
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {md}
      </ReactMarkdown>
    </div>
  );
}

/** 选项的「显示长度」：去掉 LaTeX 命令后估算 */
export function visualLength(s: string): number {
  const t = s
    .replace(/\\[a-zA-Z]+/g, 'x')
    .replace(/[${}^_\\]/g, '')
    .replace(/\s+/g, '');
  let n = 0;
  for (const ch of t) n += /[\u0000-\u00ff]/.test(ch) ? 0.55 : 1;
  return n;
}

export function optionColumns(options: string[]): 1 | 2 | 4 {
  if (options.some((o) => /\[图\s*\d+\]|\n/.test(o))) return options.length === 4 ? 2 : 1;
  const max = Math.max(0, ...options.map(visualLength));
  if (max <= 7 && options.length <= 4) return 4;
  if (max <= 16) return 2;
  return 1;
}

export const LETTERS = 'ABCDEFGH';

export function Options({ options, figures, marks }: { options: string[]; figures?: string[]; marks?: Record<number, 'ok' | 'bad' | 'sel'> }) {
  const cols = optionColumns(options);
  return (
    <ol className={`opts cols-${cols}`}>
      {options.map((o, i) => (
        <li key={i} className={marks?.[i] ? `mark-${marks[i]}` : undefined}>
          <span className="opt-l">{LETTERS[i]}.</span>
          <FigMd text={o} figures={figures} inline />
        </li>
      ))}
    </ol>
  );
}

/** 选项里引用的图留在选项里；其余的图（题干引用的、没引用的）统一按试卷版式放：1 张浮在右侧，多张排在题干下方 */
export function stemFigures(options: string[] = [], figures: string[] = []): { id: string; n: number }[] {
  const inOptions = new Set<number>();
  for (const t of options) for (const m of t.matchAll(FIG_RE)) inOptions.add(Number(m[1]));
  return figures.map((id, i) => ({ id, n: i + 1 })).filter((f) => !inOptions.has(f.n));
}

/** 题干里的 [图N] 占位去掉（图统一排版），多余空白收拢 */
export function stripFigureMarks(stem: string): string {
  return stem
    .replace(/[（(]?\s*\[图\s*\d+\]\s*[)）]?/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export default function QuestionView({ stem, options = [], figures = [], number }: { stem: string; options?: string[]; figures?: string[]; number?: number }) {
  const figs = stemFigures(options, figures);
  const float = figs.length === 1;
  return (
    <div className={`qv ${float ? 'qv-float' : ''}`}>
      {float && (
        <div className="qv-figs">
          <figure>
            <Figure id={figs[0].id} n={figs[0].n} />
          </figure>
        </div>
      )}
      <div className="qv-stem">
        {number !== undefined && <span className="qv-no">{number}.</span>}
        <FigMd text={stripFigureMarks(stem) || '（题干为空）'} figures={figures} />
      </div>
      {figs.length > 1 && (
        <div className="qv-figs qv-row">
          {figs.map((f) => (
            <figure key={f.id}>
              <Figure id={f.id} n={f.n} />
              <figcaption>图{f.n}</figcaption>
            </figure>
          ))}
        </div>
      )}
      {options.length > 0 && <Options options={options} figures={figures} />}
    </div>
  );
}
