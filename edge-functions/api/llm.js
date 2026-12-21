// 腾讯云 EdgeOne Pages 边缘函数：路由 /api/llm
// 文档：https://pages.edgeone.ai/zh/document/edge-functions
// 环境变量（可选，在 EdgeOne 控制台配置）：ALLOWED_ORIGINS、ALLOWED_UPSTREAMS
import { handleRelay } from '../../relay/core.js';

export function onRequest(context) {
  return handleRelay(context.request, context.env || {});
}
