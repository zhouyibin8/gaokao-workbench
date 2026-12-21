/** 增量解析 OpenAI 兼容的 SSE 流。每次 push 一段文本，返回其中完整的 data 负载。 */
export class SSEParser {
  private buf = '';
  push(chunk: string): string[] {
    this.buf += chunk.replace(/\r\n/g, '\n');
    const out: string[] = [];
    let idx: number;
    while ((idx = this.buf.indexOf('\n\n')) >= 0) {
      const event = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 2);
      const data = event
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data) out.push(data);
    }
    return out;
  }
  /** 流结束时把残留（没有以空行结尾的最后一个事件）也吐出来 */
  flush(): string[] {
    const rest = this.buf;
    this.buf = '';
    return rest.trim() ? this.push(rest + '\n\n') : [];
  }
}
