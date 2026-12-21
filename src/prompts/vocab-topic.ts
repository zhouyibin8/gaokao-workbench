/**
 * @prompt vocab-topic
 * @version 1
 * @role fast
 * 单词本按话题归类（SPEC 6.2「按话题（AI 归类）」）。话题表固定，方便分组。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export const TOPICS = ['学校与学习', '个人成长与品质', '家庭与人际', '健康与运动', '饮食与生活', '文化与艺术', '科学与技术', '历史与社会', '自然与环境', '旅行与交通', '工作与职业', '情感与态度', '通用 / 抽象'];

export const SYSTEM = `把每个英语单词归到一个话题（高考主题语境）。话题只能从下面选：${TOPICS.join('、')}。${BRIEF}${JSON_ONLY}
{"topics":{"word":"话题"}}`;
