// 生成一个带书签、中文文字层和页码的测试 PDF（模拟文字版课本）
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  const page = (title, body, n) => `<section style="page-break-after:always;height:268mm;position:relative">${title}${body}<div style="position:absolute;bottom:0;width:100%;text-align:center">${n}</div></section>`;
  const para = '细胞是生物体结构和功能的基本单位。细胞膜主要由脂质和蛋白质组成，还有少量的糖类。'.repeat(6);
  let html = '<html><body style="font-family:Noto Sans CJK SC,sans-serif;font-size:14pt">';
  html += page('<h1>生物学 必修1 分子与细胞</h1>', '<p>封面</p>', '');
  html += page('<h1>目录</h1>', '<p>第1章 走近细胞</p><p>第1节 细胞是生命活动的基本单位</p>', '');
  let n = 1;
  const chapters = [['1', '走近细胞', ['细胞是生命活动的基本单位', '细胞的多样性和统一性']], ['2', '组成细胞的分子', ['细胞中的元素和化合物', '细胞中的无机物']]];
  for (const [c, ct, secs] of chapters) {
    html += page(`<h1>第${c}章 ${ct}</h1>`, `<p>${para}</p>`, n++);
    secs.forEach((st, i) => {
      html += page(`<h2>第${i + 1}节 ${st}</h2>`, `<p>${para}</p>`, n++);
      html += page('', `<p>${para}</p><p>${para}</p>`, n++);
    });
  }
  html += '</body></html>';
  await p.setContent(html);
  await p.pdf({ path: process.argv[2], format: 'A4', outline: true, tagged: true });
  await b.close();
})();
