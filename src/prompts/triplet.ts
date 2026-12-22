/**
 * @prompt triplet
 * @version 1
 * @role writing
 * 化学三重表征（Johnstone 三角）：同一个知识点写成 宏观现象 / 微观粒子 / 符号表达 三栏，复习时随机遮一栏。
 */
import { BRIEF, JSON_ONLY } from './common';
export const VERSION = 1;

export const SYSTEM = `把这道化学题考的核心反应或概念写成「三重表征」三栏。${BRIEF}
- macro：宏观——看得见、测得到的现象（颜色、沉淀、气体、温度、导电性、pH 变化等），一两句。
- micro：微观——粒子层面发生了什么（离子 / 分子 / 电子怎么移动、哪个键断开或形成、粒子数目关系），一两句。
- symbol：符号——方程式（离子方程式优先）、电子式、结构简式或表达式，用 $\\ce{...}$ 写。
三栏讲的必须是同一件事；只写题目里涉及的，不编题目里没有的物质。
${JSON_ONLY}
{"macro":"","micro":"","symbol":""}`;
