import { CONFIG } from '../config';

const L = CONFIG.load, SIZES: Readonly<Record<string, number>> = L.files;
const TOTAL = Object.values(SIZES).reduce((a, b) => a + b, 0);

/** Ход загрузки: сначала файлы, потом подготовка города. Размеры файлов известны заранее, потому что сервер сообщает их не всегда. */
class Progress {
  /** Мегабайт пришло. */
  loaded = 0;
  readonly total = TOTAL;
  text = '';
  onChange: () => void = () => {};
  private readonly got = new Map<string, number>();
  private built = 0;
  /** Когда начался каждый этап подготовки и когда пришёл последний файл, секунды от открытия страницы. */
  readonly marks: [string, number][] = [];
  files = 0;

  /** Доля готового от 0 до 1. */
  get share(): number { return (this.loaded / TOTAL) * L.fetchShare + this.built * (1 - L.fetchShare); }

  /** Сколько мегабайт файла уже здесь. Infinity: пришёл целиком. */
  file(name: string, mb: number): void {
    const size = SIZES[name];
    if (size === undefined) return;
    const now = Math.min(size, mb), was = this.got.get(name) ?? 0;
    if (now <= was) return;
    this.got.set(name, now); this.loaded = Math.min(TOTAL, this.loaded + now - was);
    this.files = performance.now() / 1000;
    this.onChange();
  }
  /** Подготовка города: доля от 0 до 1. */
  stage(text: string, built: number): void {
    if (text !== this.text) this.marks.push([text, performance.now() / 1000]);
    this.text = text; this.built = built; this.onChange();
  }
  /** Сколько занял каждый этап: по этой строке видно, что сокращать. */
  spent(end: number): string {
    const f = (t: number): string => t.toFixed(1).replace('.', ',');
    return [`файлы до ${f(this.files)}`, ...this.marks.slice(0, -1).map(([name, t], i) => `${name.toLowerCase()} ${f((this.marks[i + 1]?.[1] ?? end) - t)}`)].join(', ');
  }
}
export const progress = new Progress();

/** Ошибка сети: её можно исправить повторной попыткой. */
export class LoadError extends Error {}

/** Скачивает файл и отмечает, сколько уже пришло. */
export async function grab(url: string): Promise<ArrayBuffer> {
  const name = url.slice(url.lastIndexOf('/') + 1);
  let r: Response;
  try { r = await fetch(url); } catch (e) { throw new LoadError(`${name}: ${String(e)}`); }
  if (!r.ok) throw new LoadError(`${name}: ${r.status}`);
  if (!r.body) { const b = await r.arrayBuffer(); progress.file(name, Infinity); return b; }
  const parts: Uint8Array<ArrayBuffer>[] = [], reader = r.body.getReader();
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value as Uint8Array<ArrayBuffer>); n += value.byteLength;
      progress.file(name, n / 1e6);
    }
  } catch (e) { throw new LoadError(`${name}: ${String(e)}`); }
  progress.file(name, Infinity);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.byteLength; }
  return out.buffer;
}
