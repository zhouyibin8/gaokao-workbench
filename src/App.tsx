import { lazy, Suspense, type ReactNode } from 'react';
import { useHashRoute } from './lib/useHashRoute';
import HomePage from './pages/HomePage';
import SettingsPage from './phase0/SettingsPage';

const AddPage = lazy(() => import('./pages/AddPage'));
const MistakePage = lazy(() => import('./pages/MistakePage'));
const ReviewPage = lazy(() => import('./pages/ReviewPage'));
const ListPage = lazy(() => import('./pages/ListPage'));
const KnowledgePage = lazy(() => import('./pages/KnowledgePage'));
const DataPage = lazy(() => import('./pages/DataPage'));
const VocabPage = lazy(() => import('./pages/VocabPage'));
const VocabReviewPage = lazy(() => import('./pages/VocabReviewPage'));
const EssaysPage = lazy(() => import('./pages/EssaysPage'));
const EssayPromptPage = lazy(() => import('./pages/EssayPromptPage'));
const EssayPage = lazy(() => import('./pages/EssayPage'));
const TextbookPage = lazy(() => import('./pages/TextbookPage'));
const TbVocabPage = lazy(() => import('./pages/TbVocabPage'));
const CurriculumPage = lazy(() => import('./phase0/CurriculumPage'));
const DeployPage = lazy(() => import('./phase0/DeployPage'));
const ConnPage = lazy(() => import('./phase0/ConnPage'));
const VisionPage = lazy(() => import('./phase0/VisionPage'));
const PdfPage = lazy(() => import('./phase0/PdfPage'));
const ReportPage = lazy(() => import('./phase0/ReportPage'));

type Go = (r: string) => void;
const MAIN: { id: string; label: string; el: (go: Go) => ReactNode }[] = [
  { id: 'home', label: '今日', el: (go) => <HomePage go={go} /> },
  { id: 'add', label: '＋ 录题', el: (go) => <AddPage go={go} /> },
  { id: 'list', label: '错题库', el: (go) => <ListPage go={go} /> },
  { id: 'knowledge', label: '知识库', el: (go) => <KnowledgePage go={go} /> },
  { id: 'vocab', label: '单词本', el: (go) => <VocabPage go={go} /> },
  { id: 'essays', label: '作文', el: (go) => <EssaysPage go={go} /> },
  { id: 'textbook', label: '课本', el: () => <TextbookPage /> },
  { id: 'tbvocab', label: '课本词表', el: () => <TbVocabPage /> },
  { id: 'curriculum', label: '课程目录', el: () => <CurriculumPage /> },
  { id: 'settings', label: '设置', el: () => <SettingsPage /> },
  { id: 'data', label: '用量与备份', el: () => <DataPage /> },
];
const TOOLS: { id: string; label: string; el: ReactNode }[] = [
  { id: 'deploy', label: '部署与设备', el: <DeployPage /> },
  { id: 'conn', label: '连通性', el: <ConnPage /> },
  { id: 'vision', label: '识别效果', el: <VisionPage /> },
  { id: 'pdf', label: '课本 PDF 体检', el: <PdfPage /> },
  { id: 'report', label: '汇总报告', el: <ReportPage /> },
];
const LATER = [
  ['Notes', 'Phase 3'],
  ['看板', 'Phase 3'],
];

export default function App() {
  const [route, go] = useHashRoute('home');
  const [head, arg] = [route.split('/')[0], route.split('/').slice(1).join('/')];
  let el: ReactNode;
  let navId = head;
  if (head === 'm' && arg) {
    el = <MistakePage key={arg} id={arg} go={go} />;
    navId = 'list';
  } else if (head === 'edit' && arg) {
    el = <AddPage key={`edit-${arg}`} editId={arg} go={go} />;
    navId = 'list';
  } else if (head === 'vocab-review') {
    el = <VocabReviewPage go={go} />;
    navId = 'vocab';
  } else if (head === 'eprompt' && arg) {
    el = <EssayPromptPage key={arg} arg={arg} go={go} />;
    navId = 'essays';
  } else if (head === 'essay' && arg) {
    el = <EssayPage key={arg} id={arg} go={go} />;
    navId = 'essays';
  } else if (head === 'review') {
    el = <ReviewPage go={go} />;
    navId = 'home';
  } else {
    const main = MAIN.find((p) => p.id === head);
    const tool = TOOLS.find((p) => p.id === head);
    el = main ? main.el(go) : tool ? tool.el : MAIN[0].el(go);
    if (!main && !tool) navId = 'home';
  }
  return (
    <div className="shell">
      <nav className="side no-print">
        <div className="brand">
          高考学习工作台
          <small>错题 · 单词 · 作文 · Phase 2</small>
        </div>
        {MAIN.map((p) => (
          <button key={p.id} className={`nav ${p.id === navId ? 'on' : ''}`} onClick={() => go(p.id)}>
            {p.label}
          </button>
        ))}
        <details className="nav-tools" open={TOOLS.some((t) => t.id === navId)}>
          <summary className="nav-sep">技术验证（Phase 0）</summary>
          {TOOLS.map((p) => (
            <button key={p.id} className={`nav ${p.id === navId ? 'on' : ''}`} onClick={() => go(p.id)}>
              {p.label}
            </button>
          ))}
        </details>
        <div className="nav-sep">后续模块</div>
        {LATER.map(([n, ph]) => (
          <div key={n} className="nav off">
            {n} <small>{ph}</small>
          </div>
        ))}
      </nav>
      <main className="main">
        <Suspense fallback={<p className="muted">加载中…</p>}>{el}</Suspense>
      </main>
    </div>
  );
}
