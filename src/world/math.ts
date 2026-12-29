export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Доля пути к цели за dt, не зависящая от частоты кадров. */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
export const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Детерминированный генератор: мир одинаков при каждом запуске. */
export function makeRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Плавный шум по решётке, значения -1..1. */
export function makeNoise(seed: number): (x: number, z: number) => number {
  const rnd = makeRandom(seed);
  const table = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) table[i] = rnd() * 2 - 1;
  const at = (ix: number, iz: number): number => table[((ix & 63) << 6) | (iz & 63)]!;
  return (x, z) => {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = smoothstep(0, 1, x - ix);
    const fz = smoothstep(0, 1, z - iz);
    return lerp(
      lerp(at(ix, iz), at(ix + 1, iz), fx),
      lerp(at(ix, iz + 1), at(ix + 1, iz + 1), fx),
      fz,
    );
  };
}
