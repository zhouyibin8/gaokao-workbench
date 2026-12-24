// Only repair clear wrapping. Preserve tabular whitespace, numbered items and equations.
export function readingText(text: string) {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/ﬁ/g, 'fi')
    .replace(/ﬂ/g, 'fl')
    .replace(/([a-z])\u00ad\n?([a-z])/g, '$1$2')
    .split('\n')
    .map((line) => (/[\t|=]| {2,}/.test(line) ? line : line.replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff，。])/g, '$1')))
    .join('\n')
    .replace(/^([^\n\t|=]{10,}[，、：])\n(?=[一-龥])/gm, '$1')
    .replace(/([一-龥])\n(?=[，。；？！])/g, '$1');
}
