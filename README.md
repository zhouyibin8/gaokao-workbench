# 高考学习工作台

只给一个学生用的 iPad PWA。当前进度：**Phase 0 技术验证工具**（SPEC 第 13 节）。

## 目录

```
relay/core.js              中转函数核心（与平台无关，不存 Key、不记日志、只转发白名单域名的 chat/completions）
edge-functions/api/llm.js  腾讯云 EdgeOne Pages 适配 → /api/llm
relay/esa-entry.js         阿里云 ESA「函数和 Pages」适配（配置见 esa.jsonc）
src/lib/                   llm 客户端（直连/中转、流式、用量记录）、Dexie 数据库、pdf.js、CER 计算
src/prompts/               所有 prompt（带版本号，可直接改；共用的简洁规则在 common.ts）
data/curriculum/           课程目录（知识树）：src/*.txt 是可编辑的大纲，npm run curriculum 生成 JSON
docs/DECISIONS.md          对 SPEC 的补充和修改（省 token、按网课组织知识树）
src/phase0/                Phase 0 的 6 个页面
scripts/mock-llm.mjs       本地模拟模型接口（不带 CORS 头，用来复现"直连失败"）
tests/                     单元测试（中转、SSE、JSON 提取、CER、PDF 分析）
```

## 本地运行

```bash
npm install
npm test
npm run dev
```

用模拟接口自测（不花钱）：先 `npm run mock-llm`，再用下面的命令启动，设置页选「自定义」，baseURL 填 `http://127.0.0.1:8787/v1`，Key 填 `test-key`，模型名随便填。

```bash
ALLOWED_UPSTREAMS=127.0.0.1 ALLOW_HTTP_UPSTREAM=1 npm run dev
```

## 部署（二选一，Phase 0 第 4 项要实测）

构建命令 `npm run build`，输出目录 `dist`。应用用 hash 路由，不需要配置 SPA 回退。

**腾讯云 EdgeOne Pages**：把仓库导入 EdgeOne Pages，框架选 Vite（或者手动填上面的构建命令和输出目录）。`edge-functions/api/llm.js` 会自动成为 `/api/llm`。

**阿里云 ESA 函数和 Pages**：仓库根目录的 `esa.jsonc` 已经配好入口（`relay/esa-entry.js`）和静态目录（`dist`）。

中转函数的环境变量（都可以不填）：

| 变量 | 作用 |
|---|---|
| `ALLOWED_ORIGINS` | 允许调用中转的页面来源，逗号分隔。不填 = 只允许同域名页面 |
| `ALLOWED_UPSTREAMS` | 额外允许转发的平台域名。默认已包含 DeepSeek、火山方舟和百炼（北京） |

**不要把 API Key 配成环境变量或写进代码。** Key 只在 iPad 的设置页里输入，存在本机。

## Phase 0 操作步骤（给 Berry）

1. 在 DeepSeek 开放平台创建 API Key，充值时只充少量金额（DeepSeek 是预付费，余额就是上限）。如果识别改用其他平台，同样设好消费上限。
2. 部署，把网址发给学生。
3. 学生在 iPad 上：打开「① 部署与设备」→ 记录；添加到主屏幕，从图标打开 → 再记录一次。
4. 「② 设置」填 Key、四个角色的模型名（识别要填支持图片的模型）。
5. 「③ 连通性」点「开始测试」，再点「探测」。
6. 「④ 识别效果」四类各 3 个样本。强烈建议填参考文本（逐字照抄原稿，包括错别字），这样会自动算字符错误率，还能看出模型有没有偷偷改掉学生的错误。
7. 「⑤ 课本 PDF 体检」选生物必修1；如果是扫描版，再跑一页 OCR 估算 token 量。
8. 「⑥ 汇总报告」→ 复制，发给 Claude Code。
