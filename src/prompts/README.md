# Prompts

每个 prompt 是一个独立文件，文件头写版本号。Berry 可以直接改这里的文字，改完重新部署即可。

| 文件 | 角色 | 用途 |
|---|---|---|
| `vision-stem.ts` | vision | 印刷体题目转写（去手写） |
| `vision-handwriting.ts` | vision | 学生手写解答原样转写（不纠错） |
| `vision-essay.ts` | vision | 手写作文原样转写（语文 / 英语） |
| `vision-page-ocr.ts` | vision | 扫描版课本单页 OCR |
| `ping.ts` | 任意 | 连通性测试 |

修改规则时，请同步把文件头的 `version` 加 1，Phase 0 报告里会记录用的是哪个版本。

Phase 1 新增：

| 文件 | 角色 | 用途 |
|---|---|---|
| vision-question.ts | vision | 一次识别：题干（去手写）+ 题目/图形/解答的位置框 |
| vision-answer.ts | vision | 答案页转写 |
| tag.ts | fast | 归到哪节网课 / 题型 / 难度（候选列表在 system 里，可被缓存） |
| diagnose.ts | reasoning | 诊断 + 核心一句话；生物开联网搜索 |
| core.ts | fast | 单独重新起草核心一句话 |
| variant.ts | reasoning | 变式题生成、独立求解（两次独立调用） |
| bio-rules.ts | — | 生物硬规则（联网搜课本原文、标出处、课本未涉及） |
