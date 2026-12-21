// 生成 PWA 图标（需要 Playwright 自带的 Chromium）。用法：node scripts/make-icons.cjs
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  for (const [name, size] of [['icon-512', 512], ['icon-192', 192], ['apple-touch-icon', 180]]) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<body style="margin:0"><div style="width:${size}px;height:${size}px;background:#2f5d50;display:flex;align-items:center;justify-content:center;color:#fff;font:700 ${Math.round(size * 0.5)}px 'Noto Sans CJK SC','PingFang SC',sans-serif;letter-spacing:0">学</div></body>`);
    await p.screenshot({ path: `public/icons/${name}.png` });
  }
  await b.close();
})();
