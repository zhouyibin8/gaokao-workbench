import { describe, expect, it } from 'vitest';
import { blankConclusion, conclusionSuggestion, readConclusion, writeConclusion } from '../src/lib/secondaryConclusion';

describe('secondary conclusion notes', () => {
  it('preserves normal Markdown and all three optional fields including student proof images', () => {
    const body = '# 原笔记\n\n正文 ![原图](img:original)';
    const draft = writeConclusion(body, blankConclusion);
    expect(readConclusion(body)).toBeNull();
    expect(readConclusion(draft)?.fields).toEqual(blankConclusion);
    const proof = '第一步\n\n第二步\n\n![证明](img:shared)\n';
    const withProof = writeConclusion(draft, { ...blankConclusion, proof });
    const updated = writeConclusion(withProof + '\n\n## 其他\n\n保留', { ...readConclusion(withProof)!.fields, conclusion: '$F=ma$' });
    expect(readConclusion(updated)?.fields).toEqual({ conclusion: '$F=ma$', conditions: '', proof });
    expect(updated).toContain(body);
    expect(updated).toContain('## 其他\n\n保留');
  });

  it('discards model proof fields and rejects markup pretending to be a proof section', () => {
    expect(conclusionSuggestion({ conclusion: '$F=ma$', conditions: '惯性参考系', proof: '模型证明', derivation: '模型推导' }))
      .toEqual({ conclusion: '$F=ma$', conditions: '惯性参考系' });
    expect(conclusionSuggestion({ conclusion: '$F=ma$\n### 证明／推导\n步骤', conditions: '推导：由式可得' }))
      .toEqual({ conclusion: '', conditions: '' });
  });
});
