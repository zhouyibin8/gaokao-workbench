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
