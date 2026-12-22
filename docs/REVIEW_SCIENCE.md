# 错题复习的科学依据和设计

Berry 的要求：参考更科学的方式（论文）来设计错题怎么复习；不同科目复习曲线不同；背诵类按单词的背法，解题类间隔更长、但要求重做全对并上传过程。

## 研究结论（只列和设计直接相关的）

| 结论 | 来源 | 在应用里怎么用 |
|---|---|---|
| **自测（主动回忆）和分散练习**是所有学习方法里证据最强的两种；重读、划线几乎没用 | Dunlosky et al., 2013, *Psychological Science in the Public Interest* 14(1) | 复习一律是「先做 / 先回忆，再看答案」，不提供「看一遍就算复习」 |
| 先尝试回忆再看答案，比反复看答案记得牢得多（测试效应） | Roediger & Karpicke, 2006, *Psychological Science* 17(3) | **重做前不显示核心一句话、错因和解析**；看答案前先回忆核心一句话 |
| 最佳复习间隔随「要记多久」变长，但不是等比例：要记 1 周时间隔约 20–40%，要记 1 年时约 5–10% | Cepeda, Vul, Rohrer, Wixted & Pashler, 2008, *Psychological Science* 19(11) | 解题类的目标是撑到月考、期末乃至高考（几个月到一年以上），间隔拉长到 3→8→21→45→90 天 |
| **连续重学（successive relearning）**：每次复习都要回忆到正确为止，跨多次、分散的复习，效果最持久；第一次多对几遍不能代替后面的分散复习 | Rawson & Dunlosky 的系列研究（如 Rawson et al., 2018；综述 Rawson & Dunlosky, 2022, *Current Directions in Psychological Science*） | 做错就当场看解析、再回忆一遍核心句（重学），间隔回到第一档；「已掌握」要求跨多次间隔都做对，不靠一次 |
| **交错练习**：不同类型的题混着做（相邻两题不能用同一方法），比同类题扎堆做的成绩高很多（随机对照实验 61% vs 38%） | Rohrer, Dedrick, Hartwig & Cheung, 2020, *Journal of Educational Psychology* 112(1) | 每天的复习队列**交错排序**：相邻两题尽量不同科、不同知识点 |
| **高把握错误更容易被纠正（hypercorrection）**：做之前很有把握、结果错了，这类错误在看了正确答案后改得最好；前提是先表态有多大把握 | Butterfield & Metcalfe, 2001, *JEP: Learning, Memory, and Cognition* 27 | 看答案前先选「有把握 / 不太确定 / 不会」；有把握却做错时特别提示，并计入看板的「自评校准」 |
| 自评容易高估（看着答案觉得"我会"） | Dunlosky et al., 2013；Bjork 的「合意困难」研究 | 「对了但不太确定」**不升档**（明天/同间隔再来）；选择题自动判分；理科大题要上传重做过程，可以让 AI 判卷 |
| 现代间隔算法（FSRS）按每个人的记忆数据拟合间隔 | Ye, Su & Cao, 2022, KDD「A Stochastic Shortest Path Algorithm for Optimizing Spaced Repetition Scheduling」；开源项目 FSRS | 现在数据还少，先用固定间隔 + 规则；积累几百条复习记录后可以换成 FSRS 拟合（复习记录里已经存了把握度和对错，够用） |

## 设计

### 两种复习方式（每道题一种，可以在错题页改）

| | 背诵 | 解题 |
|---|---|---|
| 适合 | 英语、语文全部；生物的概念、结论、术语 | 数学、物理、化学；生物的遗传计算、实验设计 |
| 默认 | 语文、英语；生物里错因是「知识类」的题 | 数学、物理、化学；生物其他题 |
| 间隔（天） | 1, 2, 4, 7, 15, 30, 60（和单词一样） | 3, 8, 21, 45, 90 |
| 重做要求 | 重新答一遍（纸上或心里），对答案 | **在纸上完整重做，拍照上传过程**，全对才算对 |
| 变式题 | 不出 | 出（门槛见下） |
| 已掌握 | 在 ≥15 天的间隔后还能答对（连续重学跨 5 次以上） | 变式题做对 |

间隔在设置里可以改。

### 一次复习的步骤（防剧透）

1. **重做**：只显示干净题干。**不显示**核心一句话、错因、解析、原来的解答。
   - 选择题点选项；解题类上传重做过程照片（必填）。
2. **看答案之前**：
   - 选把握度：有把握 / 不太确定 / 不会。
   - 回忆核心一句话（选填，可以打字，也可以心里说）。
3. **揭晓**：标准答案（选择题自动判）、核心一句话（和你回忆的并排）、当时的错因。
   - 解题类可以点「AI 判卷」：AI 看你的重做照片和标准答案，指出哪里不对（仍由你确认）。
4. **记录**：

| 结果 | 怎么排下一次 |
|---|---|
| 对 + 有把握 | 升一档 |
| 对 + 不太确定 | 不升档，同一间隔再来（背诵类明天再来） |
| 错，或选了「不会」 | 回到第一档；当场看解析、再回忆一遍核心句（重学） |
| 有把握却做错 | 同上，并提示「高把握错误，最值得记住」，计入自评校准 |

### 变式题门槛

- 「巩固中 → 待变式验证」要求：**连续 2 次「对 + 有把握」，且两次之间至少隔 7 天**。避免第 1 天、第 3 天靠记住「选 C」过关。
- 变式题的答案校验：第二遍**换一条验证路径**（反向代入、特殊值、量纲和极端情况检查），不让模型用同样的思路再算一遍，减少「同源错误」。两遍一致才用。
- 变式题界面固定有「题目疑有误」和「跳过换一题」两个按钮。

### 每天的队列

- 先按到期时间取够每日上限（最早到期的优先），再**交错排序**：相邻两题尽量不同科目、不同知识点。

## 参考文献

- Butterfield, B., & Metcalfe, J. (2001). Errors committed with high confidence are hypercorrected. *Journal of Experimental Psychology: Learning, Memory, and Cognition, 27*, 1491–1494.
- Cepeda, N. J., Vul, E., Rohrer, D., Wixted, J. T., & Pashler, H. (2008). Spacing effects in learning: A temporal ridgeline of optimal retention. *Psychological Science, 19*(11), 1095–1102.
- Dunlosky, J., Rawson, K. A., Marsh, E. J., Nathan, M. J., & Willingham, D. T. (2013). Improving students' learning with effective learning techniques. *Psychological Science in the Public Interest, 14*(1), 4–58.
- Rawson, K. A., & Dunlosky, J. (2022). Successive relearning: An underexplored but potent technique for obtaining and maintaining knowledge. *Current Directions in Psychological Science, 31*(4).
- Roediger, H. L., & Karpicke, J. D. (2006). Test-enhanced learning: Taking memory tests improves long-term retention. *Psychological Science, 17*(3), 249–255.
- Rohrer, D., Dedrick, R. F., Hartwig, M. K., & Cheung, C.-N. (2020). A randomized controlled trial of interleaved mathematics practice. *Journal of Educational Psychology, 112*(1), 40–52.
- Ye, J., Su, J., & Cao, Y. (2022). A stochastic shortest path algorithm for optimizing spaced repetition scheduling. *Proceedings of KDD 2022*, 4381–4390.
