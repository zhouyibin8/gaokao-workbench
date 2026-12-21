import { useEffect, useState } from 'react';
import { Badge, Card } from '../components';
import { Md } from '../ui/Md';
import { db } from '../lib/db';
import { buildReport } from '../lib/report';
import { loadSettings } from '../lib/settings';

export default function ReportPage() {
  const [md, setMd] = useState('');
  const [count, setCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const refresh = async () => {
    const rows = await db.p0.orderBy('at').toArray();
    setCount(rows.length);
    setMd(buildReport(rows, await loadSettings()));
  };
  useEffect(() => {
    refresh();
  }, []);

  const download = () => {
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `phase0-report-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <div className="page">
      <h1>汇总报告</h1>
      <p className="muted">把所有测试结果汇总成一份 Markdown（不含 API Key），复制后发给 Claude Code，用来决定平台、transport 默认值和 vision 模型。</p>
      <Card
        title={`共 ${count} 条记录`}
        actions={
          <>
            <button className="ghost" onClick={refresh}>
              刷新
            </button>
            <button
              className="primary"
              onClick={async () => {
                await navigator.clipboard.writeText(md);
                setCopied(true);
              }}
            >
              复制报告
            </button>
            <button onClick={download}>下载 .md</button>
            {copied && <Badge tone="ok">已复制</Badge>}
          </>
        }
      >
        <Md>{md}</Md>
      </Card>
      <Card title="清空">
        <button
          className="danger"
          onClick={async () => {
            if (confirm('清空所有 Phase 0 测试记录？设置和 Key 不受影响。')) {
              await db.p0.clear();
              refresh();
            }
          }}
        >
          清空测试记录
        </button>
      </Card>
    </div>
  );
}
