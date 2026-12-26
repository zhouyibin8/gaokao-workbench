const IMG_RE = /!\[[^\]]*\]\(img:([\w-]+)\)/g;
const ORIG_RE = /\]\(#orig:([\w-]+)\)/g;
/** 笔记里引用到的图片 id（包括整理成文字以后留着的「原截图」） */
export function noteImageIds(md: string): string[] {
  return [...new Set([...md.matchAll(IMG_RE), ...md.matchAll(ORIG_RE)].map((m) => m[1]))];
}

/** Append a checked transcription beside its source image, keeping the source intact. */
export function insertImageTranscript(md: string, id: string, text: string): string {
  const image = [...md.matchAll(IMG_RE)].find(match => match[1] === id);
  if (!image || !text.trim()) return md;
  const end = image.index + image[0].length;
  return md.slice(0, end) + '\n\n' + text.trim() + '\n\n' + md.slice(end);
}
