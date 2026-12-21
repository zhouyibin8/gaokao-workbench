import type { P0Result } from './db';
import type { Settings } from './settings';

const pct = (x: unknown) => (typeof x === 'number' ? `${(x * 100).toFixed(1)}%` : '—');
const sec = (x: unknown) => (typeof x === 'number' ? `${(x / 1000).toFixed(1)}s` : '—');
const cell = (x: unknown) => String(x ?? '—').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const date = (t: number) => new Date(t).toLocaleString('zh-CN', { hour12: false });

/** 生成 Phase 0 报告（Markdown）。不包含 API Key。 */
export function buildReport(rows: P0Result[], s: Settings): string {
  const L: string[] = [];
  L.push('# Phase 0 技术验证报告', '', `生成时间：${date(Date.now())}`, '');
  L.push('## 配置（不含 Key）', '');
  L.push(`- 平台：${s.platform}　baseURL：${s.baseURL}`);
  L.push(`- 当前 transport：${s.transport}　中转地址：${s.relayURL}`);
  L.push(`- 模型：vision=${s.models.vision || '—'}，reasoning=${s.models.reasoning || '—'}，writing=${s.models.writing || '—'}，fast=${s.models.fast || '—'}`);
  for (const [role, p] of Object.entries(s.roleProviders || {})) if (p?.enabled) L.push(`- ${role} 角色改用：${p.platform}（${p.baseURL}）`);
  const extras = Object.entries(s.extraBody).filter(([, v]) => v.trim());
  if (extras.length) L.push(`- 附加参数：${extras.map(([k, v]) => `${k}=${v}`).join('；')}`);
  L.push('');

  // 1. 部署
  const dep = rows.filter((r) => r.kind === 'deploy');
  L.push('## 1. 部署与设备', '');
  if (!dep.length) L.push('（未记录）');
  else {
    L.push('| 时间 | 网址 | 设备/系统 | 主屏幕 | SW | 持久存储 | IDB | 加载 | 中转 |', '|---|---|---|---|---|---|---|---|---|');
    for (const r of dep) {
      const d = r.data as any;
      L.push(`| ${date(r.at)} | ${cell(d.url)} | ${d.isIPad ? 'iPad' : '其他'} ${cell(d.iosVersion)} | ${d.standalone ? '是' : '否'} | ${d.swControlled ? '是' : '否'} | ${cell(d.persisted)} | ${d.idbRoundtrip ? '正常' : '失败'} | ${sec(d.loadMs)} | ${d.relayPing?.ok ? '可达 ' + sec(d.relayPing.ms) : '不可达'} |`);
    }
  }
  L.push('');

  // 2. 连通性
  const conn = rows.filter((r) => r.kind === 'conn');
  L.push('## 2. 连通性：直连 vs 中转', '');
  const tests = conn.filter((r) => Array.isArray((r.data as any).rows));
  if (!tests.length) L.push('（未测试）');
  for (const r of tests) {
    const d = r.data as any;
    L.push(`**${date(r.at)}** · ${cell(d.baseURL)}`, '');
    L.push('| 方式 | 测试 | 模型 | 结果 | 首字 | 总耗时 | token | 说明 |', '|---|---|---|---|---|---|---|---|');
    for (const x of d.rows) L.push(`| ${x.transport === 'direct' ? '直连' : '中转'} | ${x.test} | ${cell(x.model)} | ${x.ok ? '✅' : '❌'} | ${sec(x.firstTokenMs)} | ${sec(x.ms)} | ${cell(x.tokens)} | ${cell(x.note).slice(0, 160)} |`);
    L.push('');
  }
  const probes = conn.filter((r) => Array.isArray((r.data as any).probes));
  if (probes.length) {
    const last = (probes[probes.length - 1].data as any).probes as any[];
    L.push('中转请求体探测：' + last.map((p) => `${(p.size / 1048576).toFixed(2)}MB ${p.ok ? '✅' : '❌' + (p.status || '')}`).join('，'), '');
  }

  // 3. 识别
  const vis = rows.filter((r) => r.kind === 'vision');
  L.push('## 3. 识别效果', '');
  if (!vis.length) L.push('（未测试）');
  else {
    L.push('| 样本 | 类型 | 模型 | 成功 | JSON | 字符错误率 | 【?】 | 耗时 | token 入/出 | 评分 | 备注 |', '|---|---|---|---|---|---|---|---|---|---|---|');
    for (const r of vis) {
      const d = r.data as any;
      L.push(`| ${cell(d.sampleLabel)} | ${d.sampleType} | ${cell(d.model)} | ${d.ok ? '✅' : '❌'} | ${d.json ? '✅' : '❌'} | ${pct(d.cer)} | ${d.unclear ?? '—'} | ${sec(d.ms)} | ${d.inTokens ?? '—'}/${d.outTokens ?? '—'} | ${d.rating ?? '—'} | ${cell(d.notes || d.error || '')} |`);
    }
    // 按模型 × 类型汇总平均 CER
    const agg = new Map<string, number[]>();
    for (const r of vis) {
      const d = r.data as any;
      if (typeof d.cer !== 'number') continue;
      const k = `${d.model} · ${d.sampleType}`;
      if (!agg.has(k)) agg.set(k, []);
      agg.get(k)!.push(d.cer);
    }
    if (agg.size) {
      L.push('', '平均字符错误率：');
      for (const [k, v] of agg) L.push(`- ${k}：${pct(v.reduce((a, b) => a + b, 0) / v.length)}（${v.length} 个样本）`);
    }
  }
  L.push('');

  // 4. PDF
  const pdf = rows.filter((r) => r.kind === 'pdf');
  L.push('## 4. 课本 PDF', '');
  if (!pdf.length) L.push('（未测试）');
  for (const r of pdf) {
    const d = r.data as any;
    if (d.ocrSample) {
      const o = d.ocrSample;
      L.push(`- 单页 OCR（${cell(o.file)} 第 ${o.page} 页）：token ${o.inTokens}/${o.outTokens}，${sec(o.ms)}，JSON ${o.json ? '正常' : '异常'}，印刷页码 ${o.printed ?? '无'}；估算全册 ${(((o.inTokens + o.outTokens) * o.numPages) / 10000).toFixed(1)} 万 token`);
    } else {
      const chapters = (d.headings || []).filter((h: any) => h.level === 'chapter').length;
      const sections = (d.headings || []).filter((h: any) => h.level === 'section').length;
      L.push(`- **${cell(d.fileName)}**：${d.numPages} 页，**${d.kind}**（有文字层 ${d.textPages}/${d.sampledPages}，平均每页 ${Math.round(d.avgChars)} 字，汉字占比 ${pct(d.cjkRatio)}）；书签目录 ${(d.outline || []).length} 项；正则识别 ${chapters} 章 ${sections} 节；印刷页码 ${d.pageOffset ? `= PDF 页码 − ${d.pageOffset.offset}（一致率 ${pct(d.pageOffset.support)}）` : '未识别'}`);
    }
  }
  L.push('');
  return L.join('\n');
}
