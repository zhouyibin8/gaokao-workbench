import { lazy, Suspense } from 'react';
import { useHashRoute } from './lib/useHashRoute';
import SettingsPage from './phase0/SettingsPage';
import ConnPage from './phase0/ConnPage';
import VisionPage from './phase0/VisionPage';
import DeployPage from './phase0/DeployPage';
import ReportPage from './phase0/ReportPage';

const PdfPage = lazy(() => import('./phase0/PdfPage'));
const CurriculumPage = lazy(() => import('./phase0/CurriculumPage'));

const PHASE0 = [
  { id: 'deploy', label: '① 部署与设备', el: <DeployPage /> },
  { id: 'settings', label: '② 设置（API）', el: <SettingsPage /> },
  { id: 'conn', label: '③ 连通性：直连 vs 中转', el: <ConnPage /> },
  { id: 'vision', label: '④ 识别效果', el: <VisionPage /> },
  { id: 'pdf', label: '⑤ 课本 PDF 体检', el: <PdfPage /> },
  { id: 'report', label: '⑥ 汇总报告', el: <ReportPage /> },
  { id: 'curriculum', label: '课程目录（核对）', el: <CurriculumPage /> },
];

const LATER = [
  ['今日', 'Phase 1'],
  ['错题库', 'Phase 1'],
  ['作文', 'Phase 2'],
  ['单词本', 'Phase 2'],
  ['Notes', 'Phase 3'],
  ['看板', 'Phase 3'],
];

export default function App() {
  const [route, go] = useHashRoute('deploy');
  const cur = PHASE0.find((p) => p.id === route) || PHASE0[0];
  return (
    <div className="shell">
      <nav className="side">
        <div className="brand">
          高考学习工作台
          <small>Phase 0 · 技术验证</small>
        </div>
        {PHASE0.map((p) => (
          <button key={p.id} className={`nav ${p.id === cur.id ? 'on' : ''}`} onClick={() => go(p.id)}>
            {p.label}
          </button>
        ))}
        <div className="nav-sep">后续模块</div>
        {LATER.map(([n, ph]) => (
          <div key={n} className="nav off">
            {n} <small>{ph}</small>
          </div>
        ))}
      </nav>
      <main className="main">
        <Suspense fallback={<p className="muted">加载中…</p>}>{cur.el}</Suspense>
      </main>
    </div>
  );
}
