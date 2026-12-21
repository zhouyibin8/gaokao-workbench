import ReactMarkdown from 'react-markdown';
import { roomyMarkdown, tidyMarkdown } from '../lib/mathtext';
import { P, rehypePlugins, remarkPlugins } from './mdConfig';

export function Md({ children }: { children: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={{ p: P }}>
        {roomyMarkdown(tidyMarkdown(children))}
      </ReactMarkdown>
    </div>
  );
}
