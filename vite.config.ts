import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleRelay } from './relay/core.js';

/** 本地 dev / preview 时在 /api/llm 挂载与线上相同的中转逻辑。 */
function devRelay(): Plugin {
  return {
    name: 'dev-relay',
    configureServer(server) {
      server.middlewares.use('/api/llm', relayMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/llm', relayMiddleware);
    },
  };
}

async function relayMiddleware(req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const body = ['GET', 'HEAD'].includes(req.method || '') ? undefined : Buffer.concat(chunks);
  const request = new Request(`http://${req.headers.host}/api/llm`, { method: req.method, headers, body });
  const r = await handleRelay(request, {
    ALLOWED_UPSTREAMS: process.env.ALLOWED_UPSTREAMS,
    ALLOW_HTTP_UPSTREAM: process.env.ALLOW_HTTP_UPSTREAM,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
  });
  res.statusCode = r.status;
  r.headers.forEach((v, k) => res.setHeader(k, v));
  if (r.body) {
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(value);
    }
  }
  res.end();
}

export default defineConfig({
  // 相对路径：同一份构建既能放在域名根目录，也能放在 GitHub Pages 的 /gaokao-workbench/ 子路径下
  base: './',
  plugins: [
    react(),
    devRelay(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/apple-touch-icon.png'],
      manifest: {
        name: '高考学习工作台',
        short_name: '学习工作台',
        lang: 'zh-CN',
        display: 'standalone',
        orientation: 'any',
        background_color: '#f6f5f1',
        theme_color: '#2f5d50',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,woff2}'],
        globIgnores: ['pdfjs/**'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.includes('/pdfjs/'),
            handler: 'CacheFirst',
            options: { cacheName: 'pdfjs-assets', expiration: { maxEntries: 400 } },
          },
        ],
      },
    }),
  ],
  server: { host: true },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
