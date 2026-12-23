# Prompts

每个 prompt 是一个独立文件，文件头写版本号。Berry 可以直接改这里的文字，改完重新部署即可。

| 文件 | 角色 | 用途 |
|---|---|---|
| `vision-stem.ts` | vision | 学生裁好、框好图形后转写题目（去手写；可多页；图形写 [图N]） |
| `vision-handwriting.ts` | vision | 学生手写解答原样转写（不纠错） |
| `vision-essay.ts` | vision | 手写作文原样转写（语文 / 英语） |
| `vision-page-ocr.ts` | vision | 扫描版课本单页 OCR |
| `ping.ts` | 任意 | 连通性测试 |

修改规则时，请同步把文件头的 `version` 加 1，Phase 0 报告里会记录用的是哪个版本。

Phase 1 新增：

| 文件 | 角色 | 用途 |
|---|---|---|
| vision-answer.ts | vision | 答案页 / 手写答案转写 |
| tag.ts | fast | 归到哪节网课 / 题型 / 难度（候选列表在 system 里，可被缓存） |
| diagnose.ts | reasoning | 诊断 + 核心一句话；录题时可同时预选结果、题型、课次、难度；生物开联网搜索 |
| core.ts | fast | 单独重新起草核心一句话 |
| variant.ts | reasoning | 变式题生成、独立求解（两次独立调用） |
| bio-rules.ts | — | 生物硬规则（联网搜课本原文、标出处、课本未涉及） |

第二轮：`common.ts` 加了 `LAYOUT` 排版规则（小题单独成段、过程一步一行、大式子单独一行），题目、答案、诊断、变式都用它。

Phase 2 新增：

| 文件 | 角色 | 用途 |
|---|---|---|
| dict.ts | fast | 英语查词卡片（原形、音标、释义、本句义项、词形、派生、搭配、易混）；换句子时只问义项（SENSE_SYSTEM） |
| vocab-topic.ts | fast | 单词本按固定话题表归类 |
| essay-grade.ts | writing | 作文逐句批注 + 评分（维度和档次读 `data/essay-rubrics.json`；字数和扣分由前端算） |
| vision-essay.ts | vision | （Phase 0 已有）手写作文原样转写，看不清写 【?】 |

课本知识库：

| 文件 | 改动 |
|---|---|
| bio-rules.ts v3 | 新增 `BIO_RULES_LOCAL`：导入了课本包时，题目后面附【课本摘录】（本机检索，每段前面写好【必修1 第52页】），要求照抄册和页作出处，摘录没覆盖到的标【课本未涉及】；不联网 |
| diagnose.ts v5 / core.ts v2 | 生物有课本摘录时用 `BIO_RULES_LOCAL`，否则还是联网搜索 |

## Phase 3（复习 v2、Notes、周报）

| 文件 | 角色 | 用途 |
|---|---|---|
| review-check.ts v1 | vision | 复习时看重做过程的照片，对照标准答案判「全对 / 有错」，指出第一处错误（`{"correct","comment"}`） |
| notes.ts v1 | writing | 起草笔记（Markdown）。每科每类有固定小节（`SECTIONS`）；生物引用课本摘录或联网查课本并标出处；只用给的错题 / 单词 / 作文材料，不编 |
| weekly.ts v1 | writing | 周报的「下周 3 件事」。只能用报告里的数字，不许编数字 |

| 文件 | 改动 |
|---|---|
| common.ts v3 | `coreRule(subject)`：数学、物理、化学的核心句用「遇到【题目特征】，先【第一步动作】，别漏【易错条件】」，可选 `key_step`（关键第一步） |
| core.ts v3 / diagnose.ts v6 | 用 `coreRule`；理科输出多一个 `key_step` |
| variant.ts v3 | 独立求解时**换一条验证路径**（反向代入、特殊值 / 极端值、量纲或守恒、排除法），不按常规解法重算，减少两次犯同样的错；题目本身有问题时答「题目有误」 |
| essay-grade.ts v2 | 用户消息前可以加【这位老师的打分偏好】：最近 3–5 篇同类作文老师分和 AI 分的差距、老师的评语（`teacherCalibration()` 生成） |
| review-check.ts v2 | 有【这次只要求】（复习聚焦，如「只重做第(3)问」）时只判那一部分，其他小问没写不算错 |
| notes.ts v2 | 数学、物理、化学也能起草：按章 / 公式与结论 / 方法与模型 / 实验 / 易错点（数学有「考场快解法」，化学有「方程式」） |
| essay-grade.ts v3 | 读后续写：用户消息带【阅读原文】【段首句】；系统提示加衔接、伏笔、动作与情绪描写的批注要求，输出 `dims`（四项 1–5 分）和 `dimNotes` |
| alt-solution.ts v1 | 一题多解：常规通法 vs 考场快解，必须写「省在哪」和「什么时候不能用」 |
| flow-cards.ts v1 | 化学工艺流程题拆成「条件 / 操作 → 目的 → 方程式」微卡片，3–8 张，只拆题目里出现的步骤 |
| bio-chain.ts v1 | 生物非选择题按因果链采分点批改：拆 2–6 个采分点，逐点判断，给一句规范答法 |
| dictation-check.ts v1 | 语文名句默写：看手写，先照抄再逐字比对，标错别字 / 漏字 / 多字，给一句记忆提示 |
| en-extras.ts v1 | 英语：语法填空题拆成单空卡片（只拆做错的）；定位句的长难句拆解（主干 + 成分 + 翻译） |
| diagnose.ts v7 | 物理 / 化学 / 生物：概念性错误加 `refute`（直觉 → 为什么不对 → 课本表述），其他情况为 null |
| triplet.ts v1 | 化学三重表征：宏观 / 微观 / 符号三栏 |
| essay-rewrite.ts v1 | 作文单句重批：针对一条批注改写的那一句 |
| vision-sheet.ts v1 | 整页批改：一页上每道题的位置、转写、学生答案、正确答案、对错 |
| sheet-explain.ts v2 | 整页批改后：做错 / 没写 / 拿不准的题先讲（答案、思路、解析、你错在哪），支持追问；输出 `explain` + `highlight`（错在哪在照片上的框），有裁图时走识别模型 |
| clip.ts v1 | 随手摘录：把选的内容压成一句话 / 2–4 条要点 / 截图转文字（按学生的要求，不能啰嗦）；TIDY：把「待整理摘录」并进正文，图片和出处原样保留 |
| vision-en-text.ts v1 | 拍照选生词：照片里印刷的英文原样转写（不翻译、不改拼写，中文和手写笔记不要） |
| essay-imitate.ts v1 | 好句迁移：作文里改好的句子 → 句型骨架 + 为什么好 + 2 个换话题的仿写任务（不写示范） |
| vision-note-text.ts v1 | 截图 Note：手写笔记截图里的字转写出来，只用来搜索 |
| vision-note-md.ts v1 | 截图 Note 整理成 Markdown：层次、表格、公式、==重点==；能文字化的图写成文字，必须看的图给框（前端裁出来） |
