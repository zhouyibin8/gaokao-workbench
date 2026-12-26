const header = '## 二级结论';
const end = '<!-- /secondary-conclusion -->';
const labels = ['结论', '适用条件／使用场景', '证明／推导'] as const;
export const conclusionKeys = ['conclusion', 'conditions', 'proof'] as const;
export type Conclusion = Record<typeof conclusionKeys[number], string>;
export const blankConclusion: Conclusion = { conclusion: '', conditions: '', proof: '' };

export function readConclusion(markdown: string) {
  const start = markdown.indexOf(header + '\n');
  const stop = markdown.indexOf('\n' + end, start + header.length);
  if (start < 0 || stop < 0) return null;
  const contents = markdown.slice(start + header.length, stop - 1);
  const headings = labels.map(label => '\n\n### ' + label + '\n\n');
  const offsets = headings.map(h => contents.indexOf(h));
  if (offsets.some((offset, i) => offset < 0 || (i > 0 && offset <= offsets[i - 1]))) return null;
  const fields = { ...blankConclusion };
  conclusionKeys.forEach((key, i) => {
    fields[key] = contents.slice(offsets[i] + headings[i].length, offsets[i + 1]);
  });
  return { fields, start, end: stop + end.length + 1 };
}

export function writeConclusion(markdown: string, fields: Conclusion) {
  const previous = readConclusion(markdown);
  const block = [
    header,
    ...conclusionKeys.map((key, i) => '### ' + labels[i] + '\n\n' + fields[key]),
    end,
  ].join('\n\n');
  return previous
    ? markdown.slice(0, previous.start) + block + markdown.slice(previous.end)
    : [markdown.trimEnd(), block].filter(Boolean).join('\n\n');
}

/** Accept only the requested short fields, never a model-supplied proof or heading. */
export function conclusionSuggestion(raw: unknown) {
  const result = raw as Partial<Conclusion> | null;
  const field = (value: unknown) => {
    if (typeof value !== 'string') return '';
    const text = value.trim();
    return text.length <= 500 && !/[\r\n<>]|^#{1,6}\s|(?:证明|推导|证毕|解法|步骤)\s*(?:[:：]|如下)|(?:^|\s)!?\[[^\]]*\]\(/.test(text) ? text : '';
  };
  return { conclusion: field(result?.conclusion), conditions: field(result?.conditions) };
}
