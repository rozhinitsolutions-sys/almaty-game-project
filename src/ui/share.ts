/** Ссылка на игру; с временем заезда это вызов: обгони. */
export function gameLink(time = 0): string {
  const u = new URL(location.href);
  u.search = ''; u.hash = '';
  if (time > 0) u.searchParams.set('race', time.toFixed(1));
  return u.toString();
}
/** Время соперника из ссылки, с. 0 — вызова нет. */
export function rivalOf(search: string): number { const t = Number(new URLSearchParams(search).get('race')); return Number.isFinite(t) && t >= 30 && t <= 1800 ? t : 0; }
/** Открывает системное окно «Поделиться», а где его нет — копирует ссылку. */
export async function share(text: string, url: string): Promise<'shared' | 'copied' | 'failed'> {
  try { if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ title: 'Алматы: открытый мир', text, url }); return 'shared'; } } catch (e) { if ((e as DOMException).name === 'AbortError') return 'shared'; }
  try { await navigator.clipboard.writeText(`${text} ${url}`); return 'copied'; } catch { return 'failed'; }
}
