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
