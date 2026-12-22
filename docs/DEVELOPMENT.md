# 开发与部署

使用说明见根目录 [README](../README.md)。设计决定（对 SPEC 的补充和修改）见 [DECISIONS.md](DECISIONS.md)，prompt 说明见 [src/prompts/README.md](../src/prompts/README.md)。

## 代码目录

```
relay/core.js              中转函数核心（与平台无关，不存 Key、不记日志、只转发白名单域名的 chat/completions）
edge-functions/api/llm.js  腾讯云 EdgeOne Pages 适配 → /api/llm
relay/esa-entry.js         阿里云 ESA「函数和 Pages」适配（配置见 esa.jsonc）
src/lib/                   llm 客户端（直连/中转、流式、联网搜索、用量记录）、Dexie 数据库、状态机 srs.ts、答案比对 answer.ts、
                           生物出处校验 citation.ts、自动裁剪与图形增强 imageproc.ts、备份 backup.ts、AI 任务 ai.ts
src/pages/                 页面：今日、录题、错题详情/复盘、复习、错题库、知识库、用量与备份；
                           Phase 2：单词本 VocabPage、单词复习 VocabReviewPage、作文 EssaysPage / EssayPromptPage / EssayPage
src/lib/dict.ts            查词（按词缓存）、课标级别、单词本间隔复习、挖空
src/lib/essay.ts           作文切句、字数、批注校验（挂到句子上）、按规则算分、两稿对比
src/ui/Lookup.tsx          点词查词 / 拖选查短语 + 查词卡片（含课本单词表位置、课本词频、课本原句）
src/lib/textbook.ts        课本包导入（只存本机）、中文检索（汉字二元组 + BM25）、生物诊断用的课本摘录、书页出处核对、英语课本原句
src/lib/tbvocab.ts         课本词表（8 个版本书后单词表合并 + 课本词频）
src/pages/TextbookPage.tsx 课本：导入课本包、搜索、看原文；TbVocabPage.tsx 课本词表
                           Phase 3：ReviewPage（复习 v2：重做 → 自评 → 揭晓 → 重学）、ExamsPage 考试、NotesPage 笔记、
                           DashboardPage 看板 / 日报周报 / 邮件开关、TrashPage 回收站、PrintPage 组卷打印
src/lib/srs.ts             两种复习方式（解题 / 背诵）、7 天变式门槛、交错排序（设计依据 docs/REVIEW_SCIENCE.md）
src/lib/stats.ts           看板和报告的统计（漏斗、错因聚集、完成率、校准、热力图）、日报周报 Markdown
src/lib/reports.ts         日报周报存本机 + 上传到私有仓库 reports/（GitHub Contents API）
src/lib/exams.ts           考试总分（赋分）、走势、波动；src/ui/charts.tsx 折线图 / 横条图 / 统计卡 / 表格视图（dataviz 规范）
src/lib/notes.ts           笔记的相关错题检索和给 AI 的材料
data/vocab/textbook-vocab.json  课本词表数据（只有词、位置、次数，没有课本原文）；docs/textbook-vocab.csv 同样内容（Excel 可打开）
scripts/extract_textbook.py     课本 PDF → 逐页文字（PyMuPDF，推断印刷页码）
scripts/build_textbook_pack.py  逐页文字 → 课本包 zip（**不要提交到仓库**）
scripts/build_textbook_vocab.py 合并各版本单词表 + 课本词频 → data/vocab/textbook-vocab.json
data/vocab/                课标词表（初中 / 必修 / 选必），来源见 docs/DECISIONS.md
data/essay-rubrics.json    作文评分标准（语文 60 分三维度；英语应用文 15 分、读后续写 25 分五档）
src/ui/                    自动排版 QuestionView、照片框选 BoxEditor、课程目录选择、核心一句话卡片
data/error-causes.json     错因体系（SPEC 4.2）
data/textbook/             人教版生物 2019 章节目录（校验出处用）
src/prompts/               所有 prompt（带版本号，可直接改；共用的简洁规则在 common.ts）
data/curriculum/           课程目录（知识树）：src/*.txt 是可编辑的大纲，npm run curriculum 生成 JSON
docs/DECISIONS.md          对 SPEC 的补充和修改（省 token、按网课组织、生物联网搜索、核心一句话）
src/phase0/                Phase 0 的技术验证页面 + 设置页
scripts/mock-llm.mjs       本地模拟模型接口（不带 CORS 头，用来复现"直连失败"）
tests/                     单元测试（中转、SSE、JSON 提取、CER、PDF 分析、状态机、答案比对、出处校验、JSON 校验、费用、图形增强；
                           phase3.test.ts：复习 v2、错因聚集、日报、考试统计、回收站、报告上传、作文校准）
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

## 重新生成课本包和课本词表

课本 PDF 来自 GitHub 镜像 TapXWorld/ChinaTextbook；扫描版的 OCR 流程见 docs/DECISIONS.md。

```bash
python3 scripts/extract_textbook.py --json 生物 人教版 "必修1 分子与细胞" 必修1.pdf > json/生物-人教版-必修1.json
```

```bash
python3 scripts/build_textbook_pack.py json/ 课本包-生物.zip 生物
```

```bash
python3 scripts/build_textbook_vocab.py json/
```

生成的课本包推到私有仓库 `gaokao-textbooks` 的根目录（文件名不变），iPad 上「检查更新」就能拿到。

## 手动测试清单（每次大改后在 iPad 上过一遍）

- [ ] 拍一道带图的物理题：先裁剪（试一下旋转）→ 框图形和解答 → 生成题目；图形是白底黑线；排版图在右侧、选项不换行
- [ ] 题目分两页：两张照片都裁剪，第 2 页上也框图，生成后图号接着排
- [ ] 带 (1)(2) 小题的大题：每个小题单独一段；解析里过程一步一行、大式子居中
- [ ] 勾「同时 AI 诊断」：结果、题型、课次、难度被预选，标「AI 预选」；改过的不会被 AI 覆盖
- [ ] 诊断还没完成就保存：错题页显示「AI 诊断进行中」，过一会儿自动变成「已完成」
- [ ] 公式键盘：分数、上下标、根号、单位、化学式都能输入；点已有公式能改
- [ ] 手写板：用 Pencil 写一个式子，识别出来是公式（手掌放在屏幕上不会乱画）
- [ ] 「插入图片」后先打开编辑：白笔擦掉多余的字、裁剪、撤销；已有的图点「✎ 擦除 / 裁剪」也能再改
- [ ] 选择题「我的解答」里点亮我选的字母（AI 诊断能从痕迹预选）
- [ ] 分式（行内的 $\frac{1}{2}$）是全尺寸、不挤；指数里的分式保持小号
- [ ] 复盘时「＋自定义」写一个错因，下次录题还能直接点
- [ ] 复盘前看不到解析；提示要一级一级点开
- [ ] 生物题：诊断下面有联网来源；出处不存在时标黄，这时不勾「已核对」不能确认核心句；全部「原文吻合」时不用勾
- [ ] 物理题核心句：占位是「遇到【题目特征】，先【第一步动作】，别漏【易错条件】」，能填「关键第一步」
- [ ] 复习一道物理大题：重做时看不到核心句和错因；不上传过程照片「做完了」按不了；自评把握 → 看答案 → AI 判卷 → 有错 → 当场重学
- [ ] 把一道题走完「待复盘 → 巩固中 → 待变式验证 → 已掌握」（两次做对要隔 7 天；变式题界面有「题目疑有误 / 跳过换一题」）
- [ ] 英语错题点「仍加入每日复习（不出变式）」：第二天出现在复习里
- [ ] 删一道错题 → 回收站里恢复；错题库「🖨 组卷」打印 2 道题
- [ ] 记两次考试：名次走势图越往上越好，手指放图上有提示，「看表格」有数字
- [ ] Notes：生物写一节，AI 起草带出处；改一下变成「已修改」；打印右边有批注栏
- [ ] 看板各张图都有内容；日报数字和今天做的一致；打开「每天发邮件」→「测试写入权限」成功；私有仓库 Actions 手动跑一次收到邮件
- [ ] 课本高频词：前面没有 the / a / 初中词；× 隐藏一个词、在「我隐藏的词」里恢复
- [ ] 断网后打开应用：能看错题、能复习（原题），需要 AI 的地方提示联网
- [ ] 导出备份 → 在另一台设备或清空数据后导入 → 错题、图片、状态都在
- [ ] 打印知识库（分享 → 打印 → 存储为 PDF）
- [ ] 英语错题里点单词：3 秒内出卡片，「本句」义项对；再点同一个词是即时的；拖选短语能查；🔊 能发音
- [ ] 加入单词本 → 单词本里有原句；默写版打印出来中文是空的；第二天「复习单词」里出现
- [ ] 拍一篇手写语文作文：转写不改错别字；【?】没改完不能确认；批注挂在对的句子上，删除线位置对
- [ ] iPad 横放 / 竖放切换：批注在右栏 / 点数字出气泡；打印批改版有页边批注
- [ ] 写修改稿再批：对比能看到分数变化和改动；录入老师分数后显示差距
- [ ] 英语作文：标的是「语法」「拼写」，有档次；作文页有高频语法错误；作文里点单词能查
- [ ] 导入两个课本包：「课本」页显示 5 本生物、多个版本英语；搜「分泌蛋白 高尔基体」第一条是必修1 第52页附近
- [ ] 生物题诊断：解析里的出处是【必修X 第N页】，有「原文吻合」，点「看原文」页码和纸质课本一致
- [ ] 英语查词：「课本」一栏有人教版位置（如 必修1 U1）和课本原句；「课本词表」按 人教版 → 必修1 → Unit 1 筛选，和书后单词表一致
