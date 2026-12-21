# 设计决定（对 SPEC 的补充和修改）

## 2026-12-21 省 token

- **prompt 精简（v2）**：所有 prompt 只保留硬规则，示例压缩成一句。共用规则写在 `src/prompts/common.ts`：
  `BRIEF` =「直接输出结果，不写思考过程、不复述题目、不解释、不客套」。以后新写的 prompt 都拼上它。
  输出 JSON 只保留必要字段（例如【?】数量改由前端统计，不让模型输出）。
- **默认关闭深度思考**：vision / writing / fast 三个角色，在设置页的「附加参数」里默认填好关闭思考的参数
  （火山方舟 `{"thinking":{"type":"disabled"}}`，百炼 `{"enable_thinking":false}`）。reasoning 保持模型默认。
  Phase 0 连通性测试里会显示每次调用有没有产生思考内容；如果某个模型不认这个参数报错，清空即可。
- **Phase 1 自动标注知识点的做法**（待实现）：不把整棵树（数学 400+ 节点）塞进 prompt。
  分两步：先让 fast 模型在「章」里选一个，再在该章的题型/课次里选；化学只在已经上过的课次（日期 ≤ 今天）里选。

## 2026-12-21 知识树改为按网课组织

学生主要靠网课学习，错题按网课的课次/题型回顾最顺手。因此数学、化学、生物的知识树（SPEC 3.1/3.2）改为网课目录：

| 科目 | 来源 | 结构 | 文件 |
|---|---|---|---|
| 数学 | 网课「重点必考册」+「创新拔高册」 | 册 › 章 › 题型 › 模型/基本功 | `data/curriculum/src/math.txt` |
| 化学 | 李政化学 2028届高二全年课表（学生现在高二，只用高二部分） | 课程 › 学期 › 课次（带选必册、更新日期、录播/直播） | `data/curriculum/src/chemistry.txt` |
| 生物 | 万猛生物讲义目录（已确认齐全） | 课程 › 章 › 节 › 课次（带编码、讲义页码、对应课本册） | `data/curriculum/src/biology.txt` |
| 物理 | 王宇物理「大招」系列 + 专题直播 | 课程 › 章 › 课次（带 基础/重点/难点、大招编号） | `data/curriculum/src/physics.txt` |

- 编辑大纲 `.txt` 后运行 `npm run curriculum` 生成 JSON；测试会检查 JSON 是否过期、题型/模型编号是否连续、生物编码是否与章节对应、化学日期是否有序。
- 节点 id（如 `ma.core.func.t02.m03`）会被错题引用：可以改名字，**不要改 key、不要把节点挪到别的父节点下**。
- **生物仍以课本为准**：网课目录负责"挂错题"，课本原文负责"引用出处"（SPEC 第 5 节不变）。每章已标对应课本册；导入课本 PDF 后再做到"节"的对应。
- 题型树（单选/多选/实验题…，SPEC 3.3）与课程目录独立，放在 `data/curriculum/question-types.json`。
- 每科在 Phase 1 会自动加一个「未归类 / 网课未覆盖」节点，给目录里找不到的错题用。

- 物理课次没有天然编号，大纲里每节课都写了固定 key（l01、l02…）。新增课次时用一个没用过的 key，不要重新编号。
- 物理的「物理中的数列问题」和「[数列与极限]」合在同一章；所有「27版…直播」合成「27版直播」一章。

### 待确认

1. 物理第一张截图顶部被截掉了一行（直线运动开头），可能少了第一节课。
2. 数学网课的课程/老师名称。
3. 数学课程表有「是否完成 / 打卡日期」两列：要不要在应用里做网课打卡？（目前没有导入打卡数据。）

## 2026-12-21 API 平台：DeepSeek（已按官方文档核实）

来源：api-docs.deepseek.com 的 Models & Pricing、Thinking Mode、Vision 三页（2026-12-21 读取）。

- baseURL `https://api.deepseek.com`。当前模型：`deepseek-flash`（支持图片，最便宜）和 `deepseek-v4-pro`（不支持图片）。
  旧名 `deepseek-v4-flash`、`deepseek-v4-flash-vision-exp` 仍可用，但都由 flash 模型服务。
- **深度思考默认开启**，用 `{"thinking":{"type":"disabled"}}` 关闭；`reasoning_effort` 可选 low / high / max。
  默认配置：四个角色都用 `deepseek-flash`；识别、写作、快速关闭思考；推理用 `{"thinking":{"type":"enabled"},"reasoning_effort":"low"}`。
  解题效果不够时，把推理改成 `deepseek-v4-pro` 或 `reasoning_effort: high`。
- 图片用标准 `image_url` + base64 data URL，请求体上限 48 MiB；`detail: "low"` 会缩到 512×512（手写识别不要用）。
- 价格（每百万 token，flash，非高峰）：输入缓存命中 $0.003、未命中 $0.15，输出 $0.6；高峰时段（UTC 工作日 01–04、06–10 点，即北京时间 9–12、14–18 点）翻倍。
- **CORS**：实测 `api.deepseek.com` 对任意来源返回 `access-control-allow-origin`，浏览器可以直连。
  所以 transport 默认改为「直连」，部署可以用 GitHub Pages 这类纯静态托管，不需要中转函数。
  中转函数保留，只在某个角色改用不允许跨域的平台（如百炼）时使用。
- 每个角色仍可单独指定平台和 Key（例如手写识别效果不好时，识别改用其他平台）。
- DeepSeek 自动缓存重复的提示词前缀：system prompt 保持固定、放在最前面。用量记录里记下缓存命中的 token 数。
