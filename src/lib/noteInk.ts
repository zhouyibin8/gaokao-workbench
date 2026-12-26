import type { InkPt } from './ink';

export interface DraftStroke {
  tool: 'pen' | 'hl';
  color: string;
  size: number;
  pts: InkPt[];
  pressure: boolean;
}

/** A layout signature prevents old marks from lining up with unrelated edited or reflowed text. */
export function noteInkLayout(markdown: string, width: number, height: number) {
  let revision = 0;
  for (let i = 0; i < markdown.length; i++) revision = Math.imul(31, revision) + markdown.charCodeAt(i) | 0;
  return [revision, Math.round(width), Math.round(height)].join(':');
}
