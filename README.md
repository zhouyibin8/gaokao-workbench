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

## 部署

### 方式一：GitHub Pages（推荐，最简单）

DeepSeek 允许浏览器直接调用，所以不需要中转函数，纯静态网站就够了。

1. 仓库 Settings → Pages → Build and deployment → Source 选「**GitHub Actions**」。
2. 之后每次推送到 `main`，`.github/workflows/pages.yml` 会自动测试、构建并发布到 `https://<用户名>.github.io/gaokao-workbench/`。
3. 注意：**私有仓库**用 GitHub Pages 需要付费的 GitHub Pro；免费账号要把仓库设为公开。代码里不含 API Key（Key 只存在 iPad 上），公开是安全的。
4. github.io 在大陆有时慢或打不开，一定要让学生在江西用 iPad 实测（Phase 0 第 ① 步）。

### 方式二：EdgeOne Pages / 阿里云 ESA（需要中转时）

只有当某个角色改用不允许浏览器直连的平台（例如百炼）时才需要。构建命令 `npm run build`，输出目录 `dist`。

- **腾讯云 EdgeOne Pages**：导入仓库即可，`edge-functions/api/llm.js` 会自动成为 `/api/llm`。
- **阿里云 ESA 函数和 Pages**：仓库根目录的 `esa.jsonc` 已配好入口和静态目录。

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
4. 「② 设置」只需要填 Key：平台、模型（deepseek-flash）、关闭思考的参数都已预填好，保存即可。
5. 「③ 连通性」点「开始测试」。部署在 GitHub Pages 时「中转」那一半会失败，这是正常的；「探测」也不用点。
6. 「④ 识别效果」四类各 3 个样本。强烈建议填参考文本（逐字照抄原稿，包括错别字），这样会自动算字符错误率，还能看出模型有没有偷偷改掉学生的错误。
7. 「⑤ 课本 PDF 体检」选生物必修1；如果是扫描版，再跑一页 OCR 估算 token 量。
8. 「⑥ 汇总报告」→ 复制，发给 Claude Code。
