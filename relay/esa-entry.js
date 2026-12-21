// 阿里云 ESA「函数和 Pages」入口：/api/llm 走中转，其余请求交给静态资源。
// 文档：https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/build-pages
import { handleRelay } from './core.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/llm') return handleRelay(request, env || {});
    return env.Assets.fetch(request);
  },
};
