/**
 * @prompt notes
 * @version 1
 * @role writing
 * 知识归纳 Notes 起草（SPEC 8）。素材由前端整理好：课本摘录（生物）、相关错题、单词本、作文批注。
 * 只能用给出的素材，不编；学生在编辑器里改。
 */
import { BRIEF } from './common';
import { BIO_RULES, BIO_RULES_LOCAL } from './bio-rules';
export const VERSION = 1;

const SECTIONS: Record<string, Record<string, string>> = {
  生物: {
    节: '## 课本要点（逐条，每条带出处）\n## 我的易错点（来自错题，每条后括号写错因）\n## 易混概念对比（表格）\n## 术语规范（我写的说法 → 课本原话）',
  },
  英语: {
    话题词汇: '按话题分小节，表格：词 | 词性和意思 | 课标级别 | 常用搭配',
    语法专题: '## 规则要点\n## 我的错句 → 改正（表格，标错误类型）\n## 易错提醒',
    写作素材: '## 应用文：开头 / 结尾 / 功能句型\n## 读后续写：动作 / 情绪 / 环境描写（每条中英对照）',
    高频错误: '表格：错误类型 | 我写的 | 正确写法 | 出现次数，按次数排序',
  },
  语文: {
    文言文: '## 实词 ## 虚词 ## 特殊句式 ## 文化常识（表格为主，例句来自素材）',
    古诗鉴赏: '## 常用术语 ## 答题框架（按题型） ## 我的失分点',
    默写易错字: '表格：句子 | 易错字 | 我写成',
    作文素材: '按主题分类：人物事例 / 名言 / 时评角度。时事素材注明年份并写"使用前核实"',
    语言文字运用: '按题型：方法步骤 + 我的错例',
  },
};

export const NOTE_CATEGORIES: Record<'生物' | '英语' | '语文', string[]> = {
  生物: ['节'],
  英语: Object.keys(SECTIONS.英语),
  语文: Object.keys(SECTIONS.语文),
};

export function system(subject: '生物' | '英语' | '语文', category: string, localTextbook = false): string {
  const shape = SECTIONS[subject]?.[category] || '用小标题和表格组织';
  return `你是高考${subject}老师，为学生整理一篇可以直接打印复习的知识笔记（Markdown）。${BRIEF}
- 只用用户给的素材整理，素材里没有的不补充、不编例子；某部分没有素材就写"（暂无）"。
- 结构：${shape}
- 简洁：每条一行，多用表格；重点用 **加粗**；公式 $LaTeX$。不写开场白和总结。
${subject === '生物' ? (localTextbook ? BIO_RULES_LOCAL : BIO_RULES) + '\n' : ''}只输出 Markdown 正文，第一行是 # 标题。`;
}
