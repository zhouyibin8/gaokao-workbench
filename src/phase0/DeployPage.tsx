import { useEffect, useState } from 'react';
import { Badge, Card, ms } from '../components';
import { db, requestPersist } from '../lib/db';
import { probeRelay } from '../lib/llm';
import { useSettings } from '../lib/settings';
import { formatBytes } from '../lib/image';

interface Env {
  url: string;
  ua: string;
  iosVersion: string | null;
  isIPad: boolean;
  standalone: boolean;
  screen: string;
  viewport: string;
  dpr: number;
  orientation: string;
  online: boolean;
  swControlled: boolean;
  persisted: boolean | null;
  quota: string;
  idbRoundtrip: boolean;
  loadMs: number | null;
  relayPing: { ok: boolean; ms: number; status: number; error?: string };
}

async function collect(): Promise<Env> {
  const ua = navigator.userAgent;
  const iosM = ua.match(/OS (\d+)[._](\d+)/) || ua.match(/Version\/(\d+)\.(\d+)/);
  // iPadOS 13+ 的 Safari 默认伪装成 Mac：用触控点数判断
  const isIPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const standalone = (navigator as any).standalone === true || matchMedia('(display-mode: standalone)').matches;
  let quota = '未知';
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) quota = `已用 ${formatBytes(est.usage || 0)} / 可用约 ${formatBytes(est.quota || 0)}`;
  } catch {
    /* ignore */
  }
  let idbRoundtrip = false;
  try {
    const v = `t${Date.now()}`;
    await db.kv.put({ key: '__probe', value: v });
    idbRoundtrip = (await db.kv.get('__probe'))?.value === v;
    await db.kv.delete('__probe');
  } catch {
    /* ignore */
  }
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  const relay = await probeRelay(1024);
  return {
    url: location.origin,
    ua,
    iosVersion: iosM ? `${iosM[1]}.${iosM[2]}` : null,
    isIPad,
    standalone,
    screen: `${screen.width}×${screen.height}`,
    viewport: `${innerWidth}×${innerHeight}`,
    dpr: devicePixelRatio,
    orientation: innerWidth > innerHeight ? '横屏' : '竖屏',
    online: navigator.onLine,
    swControlled: !!navigator.serviceWorker?.controller,
    persisted: await requestPersist(),
    quota,
    idbRoundtrip,
    loadMs: nav ? nav.loadEventEnd || nav.domContentLoadedEventEnd : null,
    relayPing: relay,
  };
}

export default function DeployPage() {
  const settings = useSettings();
  const [env, setEnv] = useState<Env | null>(null);
  const [saved, setSaved] = useState(false);
  const refresh = () => collect().then(setEnv);
  useEffect(() => {
    refresh();
  }, []);

  const ok = (b: boolean | null, y = '是', n = '否') => (b === null ? <Badge>未知</Badge> : b ? <Badge tone="ok">{y}</Badge> : <Badge tone="warn">{n}</Badge>);

  return (
    <div className="page">
      <h1>部署与设备检测</h1>
      <p className="muted">请学生在<b>江西</b>、用<b>自己的 iPad</b> 打开部署好的网址，先在 Safari 里看一次，再「添加到主屏幕」后从主屏幕图标打开看一次，每次都点「记录本次检测」。</p>

      <Card title="添加到主屏幕">
        <ol>
          <li>用 Safari 打开本页面（不要用微信内置浏览器）。</li>
          <li>点地址栏右侧的「分享」按钮（方框加向上箭头）。</li>
          <li>选择「添加到主屏幕」，名称保持「学习工作台」，点「添加」。</li>
          <li>回到主屏幕，点新出现的图标打开——下面「主屏幕模式」应显示「是」。</li>
        </ol>
      </Card>

      <Card
        title="检测结果"
        actions={
          <>
            <button className="ghost" onClick={refresh}>
              重新检测
            </button>
            <button
              className="primary"
              disabled={!env}
              onClick={async () => {
                await db.p0.add({ at: Date.now(), kind: 'deploy', data: { ...env } });
                setSaved(true);
              }}
            >
              记录本次检测
            </button>
            {saved && <Badge tone="ok">已记录</Badge>}
          </>
        }
      >
        {!env ? (
          <p>检测中…</p>
        ) : (
          <table className="tbl">
            <tbody>
              <tr><td>网址</td><td>{env.url}</td></tr>
              <tr><td>设备</td><td>{env.isIPad ? <Badge tone="ok">iPad</Badge> : <Badge>非 iPad</Badge>} 系统版本 {env.iosVersion || '未知'}</td></tr>
              <tr><td>主屏幕模式</td><td>{ok(env.standalone)}</td></tr>
              <tr><td>屏幕 / 窗口</td><td>{env.screen} / {env.viewport}（{env.orientation}，{env.dpr}x）</td></tr>
              <tr><td>离线缓存（Service Worker）</td><td>{ok(env.swControlled, '已生效', '未生效（首次打开时正常，刷新一次后应生效）')}</td></tr>
              <tr><td>持久存储</td><td>{ok(env.persisted, '已授予', '未授予（数据仍会保存，但系统空间紧张时可能被清理；添加到主屏幕后再看一次）')}</td></tr>
              <tr><td>存储空间</td><td>{env.quota}</td></tr>
              <tr><td>本地数据库读写</td><td>{ok(env.idbRoundtrip, '正常', '失败')}</td></tr>
              <tr><td>页面加载</td><td>{ms(env.loadMs)}</td></tr>
              <tr><td>中转函数</td><td>{env.relayPing.ok ? <Badge tone="ok">可达 {ms(env.relayPing.ms)}</Badge> : settings?.transport === 'direct' ? <Badge>未部署（当前是直连，不需要）</Badge> : <Badge tone="bad">不可达 {env.relayPing.status || ''}</Badge>} {env.relayPing.error && <small className="muted">{env.relayPing.error}</small>}</td></tr>
              <tr><td>浏览器标识</td><td className="note small">{env.ua}</td></tr>
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
