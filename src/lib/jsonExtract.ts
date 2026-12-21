/** 从模型输出中取出 JSON：兼容 ```json 代码块、前后有说明文字的情况。 */
export function extractJSON<T = unknown>(text: string): { ok: true; value: T } | { ok: false; error: string } {
  const t = text.trim();
  const candidates: string[] = [t];
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1].trim());
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) candidates.push(t.slice(a, b + 1));
  for (const c of candidates) {
    try {
      return { ok: true, value: JSON.parse(c) as T };
    } catch {
      /* try next */
    }
  }
  return { ok: false, error: '输出不是合法 JSON' };
}
