# 高考学习工作台

只给一个学生用的 iPad PWA。当前进度：**Phase 1 错题库闭环**（SPEC 第 13 节）。Phase 0 的测试工具收在侧栏「技术验证」里。

## 目录

```
relay/core.js              中转函数核心（与平台无关，不存 Key、不记日志、只转发白名单域名的 chat/completions）
edge-functions/api/llm.js  腾讯云 EdgeOne Pages 适配 → /api/llm
relay/esa-entry.js         阿里云 ESA「函数和 Pages」适配（配置见 esa.jsonc）
src/lib/                   llm 客户端（直连/中转、流式、联网搜索、用量记录）、Dexie 数据库、状态机 srs.ts、答案比对 answer.ts、
                           生物出处校验 citation.ts、自动裁剪与图形增强 imageproc.ts、备份 backup.ts、AI 任务 ai.ts
src/pages/                 Phase 1 页面：今日、录题、错题详情/复盘、复习、错题库、知识库、用量与备份
src/ui/                    自动排版 QuestionView、照片框选 BoxEditor、课程目录选择、核心一句话卡片
data/error-causes.json     错因体系（SPEC 4.2）
data/textbook/             人教版生物 2019 章节目录（校验出处用）
src/prompts/               所有 prompt（带版本号，可直接改；共用的简洁规则在 common.ts）
data/curriculum/           课程目录（知识树）：src/*.txt 是可编辑的大纲，npm run curriculum 生成 JSON
docs/DECISIONS.md          对 SPEC 的补充和修改（省 token、按网课组织、生物联网搜索、核心一句话）
src/phase0/                Phase 0 的技术验证页面 + 设置页
scripts/mock-llm.mjs       本地模拟模型接口（不带 CORS 头，用来复现"直连失败"）
tests/                     单元测试（中转、SSE、JSON 提取、CER、PDF 分析、状态机、答案比对、出处校验、JSON 校验、费用、图形增强）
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

## Phase 1 怎么用（给妹妹）

1. **＋ 录题**：选科目 → 拍整道题（题目、图、你的解答拍在一张里就行）。AI 会自动框出题目（绿）、图形（蓝）、你的解答（橙），
   转写成文字，并推荐归到哪节网课。框得不对：点上面的标签，再在照片上拖一下重新框。
   点标准答案（选择题直接点字母；其他题可以拍答案页）→ 保存。
2. **复盘**：先自己选错因、写「下次看到 ___ 就想到 ___」→ AI 诊断 → 看错在哪一步 → 需要时依次点开提示 1、提示 2、完整解析。
3. **核心一句话**：AI 起草一句，你确认或改成自己的话。**生物一定要翻课本核对**，勾上「已核对」才能确认。
4. **今日**：每天点「开始复习」。先回忆核心一句话 → 在纸上或 Goodnotes 重做 → 自评 → 对答案。
   连续做对 2 次后出一道变式题，做对就「已掌握」，60 天后再抽查一次。
5. **用量与备份**：每周导出一次备份 zip，存到「文件」或网盘。

### 手动测试清单（每次大改后在 iPad 上过一遍）

- [ ] 拍一道带图的物理题：框出题目、图形、解答；图形是白底黑线；题目排版图在右侧、选项不换行
- [ ] 拖框重画图形，排版里的图跟着变
- [ ] 「改文字」里「插入图片」，题目里多出一张图
- [ ] 不等 AI 做完就点保存，保存后图形和解答都在
- [ ] 复盘前看不到解析；提示要一级一级点开
- [ ] 生物题：诊断下面有联网来源；出处不存在时标黄；不勾「已核对」不能确认核心句
- [ ] 把一道题走完「待复盘 → 巩固中 → 待变式验证 → 已掌握」（可以在错题详情里看下次复习日期）
- [ ] 断网后打开应用：能看错题、能复习（原题），需要 AI 的地方提示联网
- [ ] 导出备份 → 在另一台设备或清空数据后导入 → 错题、图片、状态都在
- [ ] 打印知识库（分享 → 打印 → 存储为 PDF）
