/**
 * Markdown 渲染的统一配置：公式（KaTeX + mhchem）、表格、单个换行也换行（过程一步一行），
 * 以小题号 (1)(2) 开头的段落加 subq 样式（悬挂缩进、段前留白）。
 */
import { Children, isValidElement, type ReactNode } from 'react';
import type { Components } from 'react-markdown';
import remarkMath from 'remark-math';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import rehypeKatex from 'rehype-katex';
import 'katex/contrib/mhchem';
import { SUBQ_START } from '../lib/mathtext';

export const remarkPlugins = [remarkGfm, remarkMath, remarkBreaks];
export const rehypePlugins: NonNullable<Parameters<typeof import('react-markdown').default>[0]['rehypePlugins']> = [
  [rehypeKatex, { throwOnError: false, strict: false }],
];

function firstText(children: ReactNode): string {
  const first = Children.toArray(children)[0];
  if (typeof first === 'string') return first;
  if (isValidElement<{ children?: ReactNode }>(first)) return firstText(first.props.children);
  return '';
}

export const P: Components['p'] = ({ children }) => <p className={SUBQ_START.test(firstText(children)) ? 'subq' : undefined}>{children}</p>;
