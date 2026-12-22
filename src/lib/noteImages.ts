const IMG_RE = /!\[[^\]]*\]\(img:([\w-]+)\)/g;
const ORIG_RE = /\]\(#orig:([\w-]+)\)/g;
/** 笔记里引用到的图片 id（包括整理成文字以后留着的「原截图」） */
export function noteImageIds(md: string): string[] {
  return [...new Set([...md.matchAll(IMG_RE), ...md.matchAll(ORIG_RE)].map((m) => m[1]))];
}
