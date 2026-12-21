import ReactMarkdown from 'react-markdown';
import { tidyMarkdown } from '../lib/mathtext';
import { P, rehypePlugins, remarkPlugins } from './mdConfig';

export function Md({ children }: { children: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={{ p: P }}>
        {tidyMarkdown(children)}
      </ReactMarkdown>
    </div>
  );
}
