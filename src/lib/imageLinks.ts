import { noteImageIds } from './noteImages';
import type { Essay, Mistake, Note } from './types';

export const IMAGE_DETACHMENTS_KEY = 'image-detachments';
export type Detachment = { id: string; record: string } & (
  { kind: 'mistake' | 'note'; draftVersion?: never } | { kind: 'essay'; draftVersion: number }
);

export function detachEssayImage(essay: Essay, version: number, id: string): Essay {
  return { ...essay, drafts: essay.drafts.map(draft => draft.version === version
    ? { ...draft, images: draft.images.filter(value => value !== id) } : draft) };
}

export function mistakeImageRoles(m: Mistake) {
  const { photos, originals, stem, figures, mine, key } = m.images;
  return [
    ...photos.map(id => ({ id, label: '拍题照片' })),
    ...(originals || []).map(id => ({ id, label: '原截图' })),
    { id: stem, label: '题干裁图' },
    ...figures.map((id, i) => ({ id, label: '配图 ' + (i + 1) })),
    { id: mine, label: '我的解答原图' },
    { id: key, label: '标准答案原图' },
  ].flatMap(row => row.id ? [{ id: row.id, label: row.label }] : []);
}

export function noteUsesImage(n: Note, id: string) {
  return n.scratchImages?.includes(id) || n.images?.includes(id) || noteImageIds(n.markdown).includes(id) || n.masks?.[id] || n.imageText?.[id];
}

export function detachMistakeImage(m: Mistake, id: string): Mistake {
  const { photos, originals, stem, figures, mine, key } = m.images;
  const filtered = photos.flatMap((photo, index) => photo === id ? [] : [index]);
  const at = figures.indexOf(id);
  const remap = (body: string) => at < 0 ? body : body.replace(/\[图\s*(\d+)\]/g, (mark, index) => {
    const old = Number(index) - 1;
    if (figures[old] === id) return '（配图已移除）';
    if (old > at) return '[图' + figures.slice(0, old + 1).filter(x => x !== id).length + ']';
    return mark;
  });
  const hasQuestion = !!(m.stem.markdown.trim() || (stem && stem !== id) ||
    photos.some(x => x !== id) || figures.some(x => x !== id));
  const removedWorkOnly = mine === id && !m.myAnswerText?.trim() && !m.myChoice?.length;
  return {
    ...m,
    images: {
      photos: filtered.map(i => photos[i]),
      originals: originals?.length === photos.length
        ? filtered.map(i => originals[i] === id ? photos[i] : originals[i])
        : originals?.filter(x => x !== id),
      stem: stem === id ? undefined : stem,
      figures: figures.filter(x => x !== id),
      mine: mine === id ? undefined : mine,
      key: key === id ? undefined : key,
    },
    stem: { ...m.stem, markdown: hasQuestion ? remap(m.stem.markdown) : '（题面图片已手动移除，原题备份可恢复）', options: m.stem.options?.map(remap) },
    myAnswerText: removedWorkOnly ? '（作答照片已手动移除）' : m.myAnswerText && remap(m.myAnswerText),
    answerKey: { ...m.answerKey, markdown: m.answerKey.markdown && remap(m.answerKey.markdown) },
    sheetExplain: m.sheetExplain && remap(m.sheetExplain),
    diagnosis: m.diagnosis && { ...m.diagnosis, fullSolution: remap(m.diagnosis.fullSolution) },
    tutoring: m.tutoring?.map(t => ({ ...t, text: remap(t.text) })),
  };
}

export function detachNoteImage(note: Note, id: string): Note {
  if (note.scratchImages?.includes(id)) {
    return { ...note, scratchImages: note.scratchImages.filter(value => value !== id) };
  }
  const images = note.images?.filter(value => value !== id);
  const masks = { ...note.masks };
  const imageText = { ...note.imageText };
  const transcript = imageText[id];
  delete masks[id];
  delete imageText[id];
  const markdown = note.markdown.replace(/(!?)\[([^\]]*)\]\((img:|#orig:)([\w-]+)\)/g,
    (whole, _image, label, scheme, ref) => ref !== id ? whole :
      scheme === '#orig:' ? '' : (label ? '（图片已移除：' + label + '）' : '（图片已移除）'));
  return { ...note, images, masks, imageText,
    markdown: transcript && !markdown.includes(transcript) ? markdown + '\n\n' + transcript : markdown };
}
