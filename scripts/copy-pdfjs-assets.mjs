// pdf.js 解析中文 PDF 需要 CMap（字符映射）文件；构建前复制到 public/pdfjs/
import { cpSync, mkdirSync } from 'node:fs';
const src = 'node_modules/pdfjs-dist';
mkdirSync('public/pdfjs', { recursive: true });
for (const d of ['cmaps', 'standard_fonts']) cpSync(`${src}/${d}`, `public/pdfjs/${d}`, { recursive: true });
console.log('pdf.js cmaps / standard_fonts copied to public/pdfjs');
