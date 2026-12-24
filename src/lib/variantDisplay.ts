export function sourceLabel(value: string) {
  return value === 'Claude' ? '历史外部出题' : value;
}

export function localDay(ms: number) {
  const date = new Date(ms);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
