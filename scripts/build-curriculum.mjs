// 把 data/curriculum/src/*.txt（大纲）转换成 data/curriculum/*.json。
// 用法：npm run curriculum          生成
//       npm run curriculum -- --check  只检查 JSON 是否与大纲一致（CI / 测试用）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { OUTLINES, parseOutline } from '../src/lib/curriculum/outline.ts';

const check = process.argv.includes('--check');
let stale = 0;
for (const [file, cfg] of Object.entries(OUTLINES)) {
  const src = `data/curriculum/src/${file}.txt`;
  const out = `data/curriculum/${file}.json`;
  const nodes = parseOutline(readFileSync(src, 'utf8'), cfg);
  const json = JSON.stringify({ subject: cfg.subject, generatedFrom: src, nodes }, null, 1) + '\n';
  const byKind = nodes.reduce((a, n) => ((a[n.kind] = (a[n.kind] || 0) + 1), a), {});
  if (check) {
    if (!existsSync(out) || readFileSync(out, 'utf8') !== json) {
      stale++;
      console.error(`过期：${out}，请运行 npm run curriculum`);
    }
  } else {
    writeFileSync(out, json);
    console.log(`${cfg.subject}：${nodes.length} 个节点 ${JSON.stringify(byKind)} → ${out}`);
  }
}
if (stale) process.exit(1);
