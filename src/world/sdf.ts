/** Расстояния до контуров на плоскости. Ими заданы стёкла, щели и фонари машин: края остаются чёткими при любом приближении. */
export type P2 = readonly [number, number];

/** Расстояние до многоугольника со знаком: внутри отрицательное. */
export function polygonDistance(p: readonly P2[], x: number, y: number): number {
  let d = Infinity, s = 1;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [ax, ay] = p[i]!, [bx, by] = p[j]!, ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay;
    const t = Math.min(1, Math.max(0, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1)));
    d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
    const a = y >= ay, b = y < by, c = ex * wy > ey * wx;
    if ((a && b && c) || (!a && !b && !c)) s = -s;
  }
  return s * Math.sqrt(d);
}
/** Расстояние до ломаной. */
export function lineDistance(p: readonly P2[], x: number, y: number): number {
  let d = Infinity;
  for (let i = 1; i < p.length; i++) {
    const [ax, ay] = p[i - 1]!, [bx, by] = p[i]!, ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay, t = Math.min(1, Math.max(0, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1)));
    d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
  }
  return Math.sqrt(d);
}
/** Скругляет углы ломаной: срезает их заданное число раз. */
export function roundCorners(p: readonly P2[], rounds: number, closed: boolean, cut = 0.25): P2[] {
  let q: P2[] = [...p];
  for (let r = 0; r < rounds; r++) {
    const o: P2[] = [];
    for (let i = 0; i < q.length - (closed ? 0 : 1); i++) { const a = q[i]!, b = q[(i + 1) % q.length]!; o.push([a[0] + (b[0] - a[0]) * cut, a[1] + (b[1] - a[1]) * cut], [b[0] + (a[0] - b[0]) * cut, b[1] + (a[1] - b[1]) * cut]); }
    if (!closed) { o.unshift(q[0]!); o.push(q[q.length - 1]!); }
    q = o;
  }
  return q;
}
/** Поле, посчитанное на сетке: вдали от линии по блокам, рядом с ней точно. */
export function rasterize(f: (x: number, y: number) => number, x0: number, y0: number, nx: number, ny: number, h: number, reach: number, put: (i: number, j: number, d: number) => void): void {
  const B = 8, skip = reach + B * h * 0.75;
  for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) {
    const m = f(x0 + (i + B / 2) * h, y0 + (j + B / 2) * h), far = Math.abs(m) > skip;
    for (let b = j; b < Math.min(ny, j + B); b++) for (let a = i; a < Math.min(nx, i + B); a++) put(a, b, far ? m : f(x0 + a * h, y0 + b * h));
  }
}
