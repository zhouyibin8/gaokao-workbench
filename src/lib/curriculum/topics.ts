/**
 * 知识结构：在网课课表（课程 › 章 › 题型 / 课次）上面再加一层「板块 › 专题」，
 * 把不同课程里讲同一块内容的章节放在一起（如数学「数列」下面同时挂重点必考册和创新拔高册的数列，
 * 化学把暑假、秋季、春季分散讲的同一专题的课次收到一起）。
 *
 * 只是换一种看法：错题挂的还是原来的课表节点 id，这里不改任何 id。
 * from 里写课表节点 id，这个节点和它下面的全部算进这个专题。
 * 课表里没被任何专题收进来的，自动放进最后的「其他」，不会丢。
 */
import type { Subject } from './outline';

export interface TopicDef {
  key: string;
  /** 不写就用唯一来源节点的名字 */
  name?: string;
  from?: string[];
  children?: TopicDef[];
}

const range = (prefix: string, keys: string) => keys.split(' ').map((k) => `${prefix}.${k}`);
const both = (k: string) => [`ma.core.${k}`, `ma.adv.${k}`];
const ch = (term: string, keys: string) => range(`ch.lz.${term}`, keys);

export const TOPICS: Partial<Record<Subject, TopicDef[]>> = {
  数学: [
    {
      key: 'pre',
      name: '预备知识',
      children: [
        { key: 'set', name: '集合与常用逻辑', from: ['ma.adv.set'] },
        { key: 'ineq', name: '不等式', from: both('ineq') },
        { key: 'cplx', name: '复数', from: both('cplx') },
      ],
    },
    {
      key: 'fn',
      name: '函数与导数',
      children: [
        { key: 'func', name: '函数', from: both('func') },
        { key: 'deriv', name: '导数', from: both('deriv') },
      ],
    },
    {
      key: 'trig',
      name: '三角与向量',
      children: [
        { key: 'trig', name: '三角函数', from: both('trig') },
        { key: 'tri', name: '解三角形', from: both('tri') },
        { key: 'vec', name: '平面向量', from: both('vec') },
      ],
    },
    { key: 'seq', name: '数列', from: both('seq') },
    {
      key: 'solid',
      name: '立体几何',
      children: [
        { key: 'mc', name: '立体几何选填', from: both('solid-mc') },
        { key: 'big', name: '立体几何大题', from: both('solid-big') },
      ],
    },
    {
      key: 'analytic',
      name: '解析几何',
      children: [
        { key: 'line', name: '直线和圆', from: both('line-circle') },
        { key: 'conic-mc', name: '圆锥曲线选填', from: both('conic-mc') },
        { key: 'conic-big', name: '圆锥曲线大题', from: both('conic-big') },
      ],
    },
    {
      key: 'stat',
      name: '计数原理与概率统计',
      children: [
        { key: 'count', name: '计数原理', from: both('count') },
        { key: 'prob', name: '概率统计', from: both('prob') },
      ],
    },
  ],

  物理: [
    {
      key: 'mech',
      name: '力学',
      children: [
        { key: 'kin', from: ['ph.wy.kin'] },
        { key: 'force', from: ['ph.wy.force'] },
        { key: 'newton', from: ['ph.wy.newton'] },
        { key: 'curve', from: ['ph.wy.curve'] },
        { key: 'grav', name: '万有引力与天体', from: ['ph.wy.grav'] },
        { key: 'energy', from: ['ph.wy.energy'] },
        { key: 'momentum', from: ['ph.wy.momentum'] },
      ],
    },
    {
      key: 'em',
      name: '电磁学',
      children: [
        { key: 'efield', from: ['ph.wy.efield'] },
        { key: 'circuit', from: ['ph.wy.circuit'] },
        { key: 'bfield', from: ['ph.wy.bfield'] },
        { key: 'induction', from: ['ph.wy.induction'] },
        { key: 'ac', name: '交变电流', from: ['ph.wy.ac'] },
      ],
    },
    {
      key: 'lab',
      name: '实验',
      children: [
        { key: 'mech', from: ['ph.wy.mech-lab'] },
        { key: 'circ', from: ['ph.wy.circ-lab'] },
        { key: 'method', name: '实验题方法（直播）', from: range('ph.wy.live27', 'l04 l05') },
      ],
    },
    {
      key: 'elective',
      name: '热学 · 振动波动 · 光与原子',
      children: [
        { key: 'thermo', from: ['ph.wy.thermo'] },
        { key: 'wave', name: '振动与波', from: ['ph.wy.wave'] },
        { key: 'atom', name: '光学与原子物理', from: ['ph.wy.atom'] },
      ],
    },
    {
      key: 'math',
      name: '数学物理方法',
      children: [
        { key: 'dim-geo', from: ['ph.wy.dim-geo'] },
        { key: 'quad', from: ['ph.wy.quad'] },
        { key: 'deriv', from: ['ph.wy.deriv'] },
        { key: 'seq', from: ['ph.wy.seq'] },
        { key: 'geo', from: ['ph.wy.geo'] },
        { key: 'live', name: '数物结合（直播）', from: range('ph.wy.live27', 'l07 l08 l09') },
      ],
    },
    {
      key: 'skill',
      name: '解题技巧（直播）',
      children: [
        { key: 'mc', name: '选择题技巧', from: range('ph.wy.live27', 'l01 l02 l03') },
        { key: 'calc', name: '计算题答题模板', from: ['ph.wy.live27.l06'] },
        { key: 'model', name: '建模与二级结论', from: range('ph.wy.live27', 'l10 l11 l12') },
      ],
    },
  ],

  化学: [
    {
      key: 'principle',
      name: '化学反应原理（选必1）',
      children: [
        { key: 'heat', name: '化学反应与热能', from: [...ch('gift', 'xb1g-01'), ...ch('autumn', 'xb1-01')] },
        { key: 'rate', name: '化学反应速率与化学平衡', from: [...ch('summer', 'xb1-01 xb1-02 xb1-03 live-01'), ...ch('autumn', 'xb1-02 xb1-03 xb1-04 xb1-05 xb1-06 xb1-07 xb1-08 xb1-09')] },
        { key: 'ion', name: '水溶液中的离子反应与平衡', from: [...ch('summer', 'xb1-04 xb1-05 xb1-06 xb1-07 xb1-08 live-02'), ...ch('autumn', 'xb1-10 xb1-11 xb1-12 xb1-13 xb1-14 xb1-15')] },
        { key: 'echem', name: '电化学', from: [...ch('gift', 'xb1g-02 xb1g-03'), ...ch('autumn', 'xb1g-01 xb1g-02 xb1-16 xb1-17 xb1-18 xb1-19')] },
        { key: 'review', name: '选必1 阶段复习', from: ch('autumn', 'live-01 live-02') },
      ],
    },
    {
      key: 'structure',
      name: '物质结构与性质（选必2）',
      children: [
        { key: 'atom', name: '原子结构与元素周期律', from: ch('autumn', 'xb2-01 xb2-02 xb2-06') },
        { key: 'molecule', name: '分子结构与性质', from: ch('autumn', 'xb2-03 xb2-04 xb2-05') },
        { key: 'crystal', name: '晶体结构与性质', from: ch('spring', 'xb2-07 xb2-08 xb2-09 xb2-10') },
      ],
    },
    {
      key: 'organic',
      name: '有机化学基础（选必3）',
      children: [
        { key: 'basis', name: '有机物的结构与研究方法', from: ch('spring', 'xb3-01 xb3-02 xb3-03') },
        { key: 'hydrocarbon', name: '烃', from: [...ch('winter', 'xb3-01 xb3-02'), ...ch('spring', 'xb3-04')] },
        { key: 'derivative', name: '烃的衍生物', from: [...ch('winter', 'xb3-03 xb3-04 xb3-05 xb3-06'), ...ch('spring', 'xb3-05 xb3-06 xb3-07 xb3-08 xb3-09')] },
        { key: 'polymer', name: '生物大分子与高分子', from: [...ch('winter', 'xb3-07 xb3-08'), ...ch('spring', 'xb3-10')] },
        { key: 'synthesis', name: '同分异构与有机合成推断', from: ch('spring', 'xb3-11 xb3-12 xb3-13 xb3-14') },
        { key: 'lab', name: '有机实验', from: ch('spring', 'xb3-15 xb3-16') },
        { key: 'review', name: '选必3 阶段复习', from: [...ch('winter', 'live-01 live-02'), ...ch('spring', 'live-01')] },
      ],
    },
    { key: 'final', name: '综合复习', from: [...ch('autumn', 'live-03'), ...ch('spring', 'live-02')] },
  ],

  生物: [
    { key: 'cell', name: '分子与细胞（必修1）', children: range('bi.course', 'c01 c02 c03 c04').map((id) => ({ key: id.split('.').pop()!, from: [id] })) },
    { key: 'gene', name: '遗传与进化（必修2）', children: range('bi.course', 'c05 c06 c07 c08 c09').map((id) => ({ key: id.split('.').pop()!, from: [id] })) },
    { key: 'homeo', name: '稳态与调节（选必1）', children: range('bi.course', 'c10 c11').map((id) => ({ key: id.split('.').pop()!, from: [id] })) },
    { key: 'eco', name: '生物与环境（选必2）', children: [{ key: 'c12', from: ['bi.course.c12'] }] },
    { key: 'tech', name: '生物技术与工程（选必3）', children: range('bi.course', 'c13 c14 c15 c16').map((id) => ({ key: id.split('.').pop()!, from: [id] })) },
  ],
};
