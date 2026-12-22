import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { purgeTrash } from './lib/mistakes';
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
const TrashPage = lazy(() => import('./pages/TrashPage'));
const ExamsPage = lazy(() => import('./pages/ExamsPage'));
const NotesPage = lazy(() => import('./pages/NotesPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const NoteEditor = lazy(() => import('./pages/NotesPage').then((m) => ({ default: m.NoteEditor })));
const NotesPrint = lazy(() => import('./pages/NotesPage').then((m) => ({ default: m.NotesPrint })));
const PrintPage = lazy(() => import('./pages/PrintPage'));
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
  { id: 'board', label: '看板 · 周报', el: (go) => <DashboardPage go={go} /> },
  { id: 'notes', label: 'Notes', el: (go) => <NotesPage go={go} /> },
  { id: 'exams', label: '考试', el: () => <ExamsPage /> },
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

export default function App() {
  const [route, go] = useHashRoute('home');
  useEffect(() => {
    // 回收站里超过 30 天的错题彻底删除
    purgeTrash().catch(() => {});
    // 日报 / 周报：打开时、切到后台时重新计算，打开了邮件就上传（懒加载，不进首屏包）
    const sync = () => import('./lib/reports').then((m) => m.syncReports()).catch(() => {});
    const t = setTimeout(sync, 3000);
    const onHide = () => document.visibilityState === 'hidden' && sync();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      clearTimeout(t);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);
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
  } else if (head === 'reports') {
    el = <DashboardPage go={go} />;
    navId = 'board';
  } else if (head === 'note' && arg) {
    el = <NoteEditor key={arg} id={arg} go={go} />;
    navId = 'notes';
  } else if (head === 'notes-print') {
    el = <NotesPrint go={go} />;
    navId = 'notes';
  } else if (head === 'trash') {
    el = <TrashPage go={go} />;
    navId = 'list';
  } else if (head === 'print') {
    el = <PrintPage go={go} />;
    navId = 'list';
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
          <small>错题 · 单词 · 作文 · 考试 · Phase 3</small>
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
      </nav>
      <main className="main">
        <Suspense fallback={<p className="muted">加载中…</p>}>{el}</Suspense>
      </main>
    </div>
  );
}
