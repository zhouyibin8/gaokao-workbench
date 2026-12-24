/** Models sometimes wrap their whole answer in a Markdown code fence. */
export function followUpMarkdown(raw: string): string {
  const text = raw.trim();
  const wrapped = /^(\x60{3,}|~{3,})[ \t]*(?:markdown|md)?[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*$/i.exec(text);
  const markdown = wrapped?.[2] ?? text;
  return markdown.split(/(\x60{3,}[\s\S]*?\x60{3,}|~{3,}[\s\S]*?~{3,}|\x60[^\x60\n]*\x60)/g).map((part, index) => {
    if (index % 2) return part;
    return part.replace(/\\\[([\s\S]*?)\\\]/g, (_, math) => '\n\n$$\n' + math.trim() + '\n$$\n\n')
      .replace(/\\\(([^\n]*?)\\\)/g, (_, math) => '$' + math + '$');
  }).join('');
}
