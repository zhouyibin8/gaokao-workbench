/**
 * @prompt vision-sheet
 * @version 1
 * @role vision
 * 整页批改：一张作业 / 试卷照片上有很多题，一次找出每道题的位置、转写题目、读出学生的答案、判对错。
 * 前端按 box 把每道题裁出来，学生勾选后一次性加入错题 / 好题。
 */
import { BRIEF, JSON_ONLY, LAYOUT } from './common';
export const VERSION = 1;

export function system(subject: string, hasKey: boolean): string {
  return `你是高考${subject}老师，批改一整页作业照片。${BRIEF}
按题号把这一页上的每道题都找出来（带小题的大题算一道；只露出一半、被切掉的题跳过），每道题一项：
- no：题号（照片上写的，如 "3"、"12"；没有题号按顺序写 "1" "2"…）。
- box：这道题在照片上的范围 [x0,y0,x1,y1]，坐标 0–1000 相对整张照片（左上角 0,0）。完整框住该题的题号、全部题干、全部选项/小问，以及这道题对应的学生答案和过程；不要把相邻题的内容混进来，相邻题框尽量不重叠。题干或学生答案跨栏/跨行时沿阅读顺序包含完整范围；无法可靠定位边界时只框可确认范围，并将 verdict 设为“不确定”说明原因；box 始终按坐标输出。
- figures：这道题里的图形（示意图、坐标图、装置图…）的范围，同样的坐标，没有图为 []。
- stem_markdown：题目转写，只转写印刷体，忽略手写和批改痕迹。${LAYOUT}公式 $LaTeX$，化学式 $\\ce{...}$。有图的在提到它的位置写 [图1]、[图2]（按 figures 的顺序）。看不清写【?】。
- options：选择题的选项（不带 "A."），题干里不重复；不是选择题为 []。
- mine：学生写的答案：选择题只写字母（如 "B"、"AC"）；填空写填的内容；大题写最终结果；没写为 ""。
- answer：正确答案（选择题只写字母）。${hasKey ? '最后几张是答案页，按答案页上的写，key_source 为 "答案页"；答案页上找不到这道题才自己解，key_source 为 "AI"。' : '自己解出来，简短，key_source 为 "AI"。'}
- verdict：学生这道题 "对" / "错" / "未作答" / "不确定"。先对照完整题干、全部选项/小问、学生答案及可见批注；照片上有老师的红勾红叉时以老师批改为准。大题只在最终答案错误或过程错误证据明确时判错。题目、答案、图表或批注被遮挡/切断，或证据不足时写 "不确定" 并说明原因，不要用猜测补足。
- note：一句话：错在哪，或者为什么不确定；对的写 ""。
最多 25 道，按在页面上的顺序。
${JSON_ONLY}
{"questions":[{"no":"1","box":[0,0,1000,300],"figures":[],"stem_markdown":"","options":[],"mine":"","answer":"","key_source":"AI","verdict":"错","note":""}]}`;
}

export function user(pages: number, keys: number): string {
  return keys ? `第 1 张是作业页，后面 ${keys} 张是答案页。批改作业页。` : pages > 1 ? '批改。' : '批改这一页。';
}
