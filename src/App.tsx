import PhotoSyncStatus from './ui/PhotoSyncStatus';
import { startPhotoSync } from './lib/photoSync';
import { getPhotoSyncState } from './lib/photoSyncState';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { isParentDevice } from './lib/device';
import { useKeyboardInput } from './lib/useKeyboardInput';
import DraftPaper from './ui/DraftPaper';
import ClipHost, { PasteToNote } from './ui/Clip';
import { purgeTrash } from './lib/mistakes';
import { useHashRoute } from './lib/useHashRoute';
import HomePage from './pages/HomePage';
import SettingsPage from './phase0/SettingsPage';
import Countdown from './ui/Countdown';

const AddPage = lazy(() => import('./pages/AddPage'));
const InboxPage = lazy(() => import('./pages/InboxPage'));
const SheetPage = lazy(() => import('./pages/SheetPage'));
const DictationPage = lazy(() => import('./pages/DictationPage'));
const MistakePage = lazy(() => import('./pages/MistakePage'));
const ReviewPage = lazy(() => import('./pages/ReviewPage'));
const ListPage = lazy(() => import('./pages/ListPage'));
const ImageManagementPage = lazy(() => import('./pages/ImageManagementPage'));
const DataPage = lazy(() => import('./pages/DataPage'));
const VocabPage = lazy(() => import('./pages/VocabPage'));
const VocabReviewPage = lazy(() => import('./pages/VocabReviewPage'));
const EssaysPage = lazy(() => import('./pages/EssaysPage'));
const EssayPromptPage = lazy(() => import('./pages/EssayPromptPage'));
const EssayPage = lazy(() => import('./pages/EssayPage'));
const TextbookPage = lazy(() => import('./pages/TextbookPage'));
const VocabPhotoPage = lazy(() => import('./pages/VocabPhotoPage'));
const GramBankPage = lazy(() => import('./pages/GramBankPage'));
const TbVocabPage = lazy(() => import('./pages/TbVocabPage'));
const TrashPage = lazy(() => import('./pages/TrashPage'));
const ExamsPage = lazy(() => import('./pages/ExamsPage'));
const NotesPage = lazy(() => import('./pages/NotesPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const NoteEditor = lazy(() => import('./pages/NotesPage').then((m) => ({ default: m.NoteEditor })));
const NoteReviewPage = lazy(() => import('./pages/NotesPage').then((m) => ({ default: m.NoteReviewPage })));
const NotesPrint = lazy(() => import('./pages/NotesPage').then((m) => ({ default: m.NotesPrint })));
const PrintPage = lazy(() => import('./pages/PrintPage'));
const ParentPage = lazy(() => import('./pages/ParentPage'));
const VariantsPage = lazy(() => import('./pages/VariantsPage'));
const VariantReviewPage = lazy(() => import('./pages/VariantsPage').then(m => ({ default: m.VariantReviewPage })));
const CurriculumPage = lazy(() => import('./phase0/CurriculumPage'));
const DeployPage = lazy(() => import('./phase0/DeployPage'));
const ConnPage = lazy(() => import('./phase0/ConnPage'));
const VisionPage = lazy(() => import('./phase0/VisionPage'));
const PdfPage = lazy(() => import('./phase0/PdfPage'));
const ReportPage = lazy(() => import('./phase0/ReportPage'));

type Go = (r: string) => void;
function Redirect({ to, go }: { to: string; go: Go }) {
  useEffect(() => {
    go(to);
  }, [to, go]);
  return null;
}
const MAIN: { id: string; label: string; el: (go: Go) => ReactNode }[] = [
  { id: 'home', label: '今日', el: (go) => <HomePage go={go} /> },
  { id: 'add', label: '录题', el: (go) => <AddPage go={go} /> },
  { id: 'inbox', label: '快拍收件箱', el: (go) => <InboxPage go={go} /> },
  { id: 'sheet', label: '整页批改', el: (go) => <SheetPage go={go} /> },
  { id: 'list', label: '错题库', el: (go) => <ListPage go={go} /> },
  { id: 'variants', label: '变式待做', el: (go) => <VariantsPage go={go} /> },
  // 旧的「知识库」页并进了 Notes：旧链接直接去 Notes
  { id: 'knowledge', label: '知识库', el: (go) => <Redirect to="notes" go={go} /> },
  { id: 'dictation', label: '语文默写小测', el: (go) => <DictationPage go={go} /> },
  { id: 'vocab', label: '单词本', el: (go) => <VocabPage go={go} /> },
  { id: 'essays', label: '作文', el: (go) => <EssaysPage go={go} /> },
  { id: 'board', label: '看板 · 周报', el: (go) => <DashboardPage go={go} /> },
  { id: 'notes', label: 'Notes · 知识库', el: (go) => <NotesPage go={go} /> },
  { id: 'exams', label: '考试', el: () => <ExamsPage /> },
  { id: 'textbook', label: '课本', el: () => <TextbookPage /> },
  { id: 'tbvocab', label: '课本词表', el: () => <TbVocabPage /> },
  { id: 'curriculum', label: '知识树', el: () => <CurriculumPage /> },
  { id: 'settings', label: '设置', el: () => <SettingsPage /> },
  { id: 'data', label: '用量与备份', el: () => <DataPage /> },
  { id: 'parent', label: '家长后台', el: (go) => <ParentPage go={go} /> },
];
/** 侧栏：主目录 + 子目录。只有一项的组直接是一个按钮；有子目录的组点开 / 收起，当前页面所在的组自动展开 */
const NAV_BASE: { label: string; ids: string[] }[] = [
  { label: '今日', ids: ['home'] },
  { label: '错题', ids: ['add', 'inbox', 'sheet', 'list', 'variants', 'dictation', 'trash'] },
  { label: '英语单词', ids: ['vocab', 'tbvocab'] },
  { label: '作文', ids: ['essays'] },
  { label: 'Notes · 知识库', ids: ['notes'] },
  { label: '考试', ids: ['exams'] },
  { label: '看板 · 周报', ids: ['board', 'reports'] },
  { label: '资料', ids: ['textbook', 'curriculum'] },
  { label: '设置', ids: ['settings', 'data', 'parent'] },
];
/** 家长的设备：家长后台放最上面 */
const NAV = isParentDevice() ? [{ label: '家长后台', ids: ['parent'] }, ...NAV_BASE.map((g) => ({ ...g, ids: g.ids.filter((x) => x !== 'parent') }))] : NAV_BASE;
const SUB_LABEL: Record<string, string> = { trash: '回收站', board: '看板', reports: '日报 / 周报', settings: '设置' };
/** 侧栏图标：组用组名、页面用 id。图标单独渲染（读屏不读），组名仍是存折叠状态的 key */
const ICON: Record<string, string> = {
  今日: '☀️', 错题: '🎯', 英语单词: '🔤', 作文: '✒️', 'Notes · 知识库': '📒', 考试: '📊', '看板 · 周报': '📈', 资料: '📚', 设置: '⚙️', 家长后台: '👪',
  add: '➕', inbox: '📥', sheet: '📄', list: '🗂️', variants: '📝', dictation: '✍️', trash: '🗑️',
  vocab: '📖', tbvocab: '📋', board: '📈', reports: '📨', textbook: '📕', curriculum: '🌳',
  settings: '🔧', data: '💾', parent: '👪', deploy: '🚀', conn: '📡', vision: '👁️', pdf: '🩺', report: '🧾',
};
const Ic = ({ k }: { k: string }) => (ICON[k] ? <span className="nav-ic" aria-hidden>{ICON[k]}</span> : null);
const SIDE_KEY = 'sideHidden';
const OPEN_KEY = 'navOpen';

const TOOLS: { id: string; label: string; el: ReactNode }[] = [
  { id: 'deploy', label: '部署与设备', el: <DeployPage /> },
  { id: 'conn', label: '连通性', el: <ConnPage /> },
  { id: 'vision', label: '识别效果', el: <VisionPage /> },
  { id: 'pdf', label: '课本 PDF 体检', el: <PdfPage /> },
  { id: 'report', label: '汇总报告', el: <ReportPage /> },
];

export default function App() {
  useKeyboardInput();
  const [route, go] = useHashRoute('home');
  const [hidden, setHidden] = useState(() => localStorage.getItem(SIDE_KEY) === '1');
  const setHide = (h: boolean) => {
    setHidden(h);
    localStorage.setItem(SIDE_KEY, h ? '1' : '0');
  };
  // 手动点开的组（当前页面所在的组总是展开）
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]')));
  const toggleGroup = (label: string, close: boolean) => {
    const next = new Set(openGroups);
    if (close || next.has(label)) next.delete(label);
    else next.add(label);
    setOpenGroups(next);
    localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
  };
  useEffect(() => {
    const stopPhotoSync = startPhotoSync();
    // 回收站里超过 30 天的错题彻底删除
    purgeTrash().catch(() => {});
    // 旧版错题里的笔记搬进 Notes（只搬一次，搬过的就没了）
    import('./lib/kb').then((m) => m.migrateMistakeNotes()).catch(() => {});
    // 日报 / 周报：打开时、切到后台时重新计算，打开了邮件就上传（懒加载，不进首屏包）
    const sync = (urgent = false) => {
      import('./lib/reports').then((m) => m.syncReports()).catch(() => {});
      // 文字数据自动同步到私有仓库（有变化才传；切到后台时不受 10 分钟间隔限制）
      // 之后再传图片（错开，免得两边同时往仓库提交）
      import('./lib/sync')
        .then((m) => m.syncData({ urgent }))
        .then(async result => {
          if (result === 'error' || urgent || isParentDevice()) return;
          const photos = await getPhotoSyncState();
          if (photos.revision === photos.uploaded) await import('./lib/imageSync').then(m => m.syncImages());
        })
        .catch(() => {});
      // 收件箱里没处理完的照片继续处理
      if (!urgent && !isParentDevice()) import('./lib/inbox').then((m) => m.processInbox()).catch(() => {});
      // 家长后台：错题 / Notes 的图片传上去给家长看；家长发来的变式题加进对应错题（家长设备上这两个都不做）
      if (!urgent && !isParentDevice()) {
        import('./lib/parent').then((m) => m.applyOutbox()).catch(() => {});
      }
    };
    const t = setTimeout(() => sync(), 3000);
    const onHide = () => document.visibilityState === 'hidden' && sync(true);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      clearTimeout(t);
      stopPhotoSync();
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);
  const [head, arg] = [route.split('/')[0], route.split('/').slice(1).join('/')];
  let el: ReactNode;
  let navId = head;
  if (head === 'm' && arg) {
    el = <MistakePage key={arg} id={arg} go={go} />;
    navId = 'list';
  } else if (head.split('?')[0] === 'images') {
    el = <ImageManagementPage />;
    navId = 'home';
  } else if (head === 'variants' && arg === 'review') {
    el = <VariantReviewPage go={go} />;
    navId = 'list';
  } else if (head === 'variant-entry' && arg) {
    el = <AddPage key={arg} variantId={arg} go={go} />;
    navId = 'variants';
  } else if (head === 'sheet-entry' && arg) {
    el = <AddPage key={arg} sheetItemId={arg} go={go} />;
    navId = 'sheet';
  } else if (head === 'sheet' && arg) {
    el = <SheetPage key={arg} initialItem={arg} go={go} />;
  } else if (head === 'edit' && arg) {
    el = <AddPage key={`edit-${arg}`} editId={arg} go={go} />;
    navId = 'list';
  } else if (head === 'gram-bank') {
    el = <GramBankPage go={go} />;
    navId = 'list';
  } else if (head === 'vocab-photo') {
    el = <VocabPhotoPage go={go} />;
    navId = 'vocab';
  } else if (head === 'vocab-review') {
    el = <VocabReviewPage go={go} />;
    navId = 'vocab';
  } else if (head === 'eprompt' && arg) {
    el = <EssayPromptPage key={arg} arg={arg} go={go} />;
    navId = 'essays';
  } else if (head === 'essay' && arg) {
    const [essayId, query] = arg.split('?');
    const draft = Number(new URLSearchParams(query).get('draft')) || undefined;
    el = <EssayPage key={arg} id={essayId} draftVersion={draft} go={go} />;
    navId = 'essays';
  } else if (head === 'reports') {
    el = <DashboardPage key="reports" go={go} />;
    navId = 'reports';
  } else if (head === 'note' && arg) {
    el = <NoteEditor key={arg} id={arg} go={go} />;
    navId = 'notes';
  } else if (head === 'note-review') {
    el = <NoteReviewPage go={go} />;
    navId = 'notes';
  } else if (head === 'notes-print') {
    el = <NotesPrint go={go} />;
    navId = 'notes';
  } else if (head === 'tb' && arg) {
    const [bookId, pdf] = arg.split('/');
    el = <TextbookPage key={arg} initial={{ bookId: decodeURIComponent(bookId), pdf: Number(pdf) || 1 }} />;
    navId = 'textbook';
  } else if (head === 'trash') {
    el = <TrashPage go={go} />;
    navId = 'trash';
  } else if (head === 'print') {
    el = <PrintPage go={go} />;
    navId = 'list';
  } else if (head === 'review') {
    el = <ReviewPage go={go} />;
    navId = 'home';
  } else {
    const main = MAIN.find((p) => p.id === head);
    const tool = TOOLS.find((p) => p.id === head);
    // 家长的设备：首页就是家长后台
    const fallback = isParentDevice() ? MAIN.find((p) => p.id === 'parent')! : MAIN[0];
    el = main ? main.el(go) : tool ? tool.el : fallback.el(go);
    if (!main && !tool) navId = fallback.id;
  }
  return (
    <div className={`shell ${hidden ? 'side-hidden' : ''}`}>
      {!hidden && (
        <nav className="side no-print">
          <div className="brand">
            <div className="brand-row">
              <span>高考学习工作台</span>
              <button className="ghost side-toggle" onClick={() => setHide(true)} aria-label="收起侧栏" title="收起侧栏，屏幕更大">
                «
              </button>
            </div>
            <Countdown />
            {isParentDevice() && <div className="small muted">家长设备 · 妹妹数据的只读副本</div>}
          </div>
          <PasteToNote />
          {NAV.map((g) => {
            const single = g.ids.length === 1;
            const active = g.ids.includes(navId) || (g.label === '设置' && TOOLS.some((t) => t.id === navId));
            if (single)
              return (
                <button key={g.label} className={`nav ${active ? 'on' : ''}`} onClick={() => go(g.ids[0])}>
                  <Ic k={g.label} />
                  {g.label}
                </button>
              );
            const open = active || openGroups.has(g.label);
            return (
              <div key={g.label} className={`nav-group ${open ? 'open' : ''}`}>
                <button className={`nav nav-head ${active ? 'in' : ''}`} aria-expanded={open} onClick={() => toggleGroup(g.label, open && !active)}>
                  <span>
                    <Ic k={g.label} />
                    {g.label}
                  </span>
                  <span className="nav-caret" aria-hidden>
                    {open ? '▾' : '▸'}
                  </span>
                </button>
                {(
                  <div className={`nav-sub ${open ? '' : 'closed'}`}>
                    {g.ids.map((id) => (
                      <button key={id} className={`nav ${id === navId ? 'on' : ''}`} onClick={() => go(id)}>
                        <Ic k={id} />
                        {SUB_LABEL[id] || MAIN.find((p) => p.id === id)?.label}
                      </button>
                    ))}
                    {g.label === '设置' && (
                      <details className="nav-tools" open={TOOLS.some((t) => t.id === navId)}>
                        <summary className="nav-sep">技术验证（Phase 0）</summary>
                        {TOOLS.map((p) => (
                          <button key={p.id} className={`nav ${p.id === navId ? 'on' : ''}`} onClick={() => go(p.id)}>
                            <Ic k={p.id} />
                            {p.label}
                          </button>
                        ))}
                      </details>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      )}
      {hidden && (
        <>
          <button className="side-show no-print" onClick={() => setHide(false)} aria-label="展开侧栏" title="展开侧栏">
            ☰
          </button>
          <PasteToNote compact />
        </>
      )}
      <main className="main">
        <PhotoSyncStatus />
        <Suspense fallback={<p className="muted">加载中…</p>}>{el}</Suspense>
      </main>
      {head !== 'note' && head !== 'note-review' && <DraftPaper route={route} />}
      <ClipHost go={go} />
    </div>
  );
}
