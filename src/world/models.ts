/** Двоичный набор сеток: позиции, нормали, индексы и при необходимости четыре байта на вершину. */
export interface PackedMesh {
  name: string;
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array | Uint16Array;
  /** Свободные данные вершины: веса костей, материал. */
  extra?: Uint8Array;
  /** Место на рисунке: 0..65535 по обеим осям, сверху вниз. */
  uv?: Uint16Array;
}

/** Позиции лежат шестнадцатью битами в пределах габарита, нормали восемью. */
export function packModels(list: readonly PackedMesh[], meta: unknown = null, grain = 1): Uint8Array {
  const head: { name: string; v: number; i: number; e: number; u?: number; lo: number[]; hi: number[] }[] = [];
  const chunks: Uint8Array[] = [];
  const put = (a: Int16Array | Uint16Array | Int8Array | Uint8Array) => { const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); const pad = new Uint8Array(Math.ceil(b.length / 4) * 4); pad.set(b); chunks.push(pad); };
  for (const m of list) {
    const v = m.position.length / 3, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    m.position.forEach((x, i) => { lo[i % 3] = Math.min(lo[i % 3]!, x); hi[i % 3] = Math.max(hi[i % 3]!, x); });
    head.push({ name: m.name, v, i: m.index.length, e: m.extra ? m.extra.length / v : 0, ...(m.uv ? { u: 1 } : {}), lo, hi });
    put(Uint16Array.from(m.position, (x, i) => Math.min(65535, Math.round((((x - lo[i % 3]!) / (hi[i % 3]! - lo[i % 3]! || 1)) * 65535) / grain) * grain)));
    put(Int8Array.from(m.normal, (x) => Math.round(Math.max(-1, Math.min(1, x)) * 127)));
    put(Uint16Array.from(m.index));
    if (m.extra) put(m.extra);
    if (m.uv) put(m.uv);
  }
  const text = new TextEncoder().encode(JSON.stringify({ meta, head }));
  const start = 4 + Math.ceil(text.length / 4) * 4;
  const out = new Uint8Array(start + chunks.reduce((s, c) => s + c.length, 0));
  new DataView(out.buffer).setUint32(0, text.length, true);
  out.fill(32, 4, start);
  out.set(text, 4);
  let at = start;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

export function unpackModels<M = null>(buf: ArrayBuffer): { meta: M; meshes: Map<string, PackedMesh> } {
  const n = new DataView(buf).getUint32(0, true);
  const { meta, head } = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as { meta: M; head: { name: string; v: number; i: number; e: number; u?: number; lo: number[]; hi: number[] }[] };
  let at = 4 + Math.ceil(n / 4) * 4;
  const take = (bytes: number) => { const o = at; at += Math.ceil(bytes / 4) * 4; return o; };
  const out = new Map<string, PackedMesh>();
  for (const h of head) {
    const q = new Uint16Array(buf, take(h.v * 6), h.v * 3), nr = new Int8Array(buf, take(h.v * 3), h.v * 3), index = new Uint16Array(buf, take(h.i * 2), h.i);
    const position = new Float32Array(h.v * 3), normal = new Float32Array(h.v * 3);
    for (let i = 0; i < position.length; i++) { const k = i % 3; position[i] = h.lo[k]! + (q[i]! / 65535) * (h.hi[k]! - h.lo[k]!); normal[i] = nr[i]! / 127; }
    const extra = h.e ? { extra: new Uint8Array(buf, take(h.v * h.e), h.v * h.e) } : {}, uv = h.u ? { uv: new Uint16Array(buf, take(h.v * 4), h.v * 2) } : {};
    out.set(h.name, { name: h.name, position, normal, index, ...extra, ...uv });
  }
  return { meta, meshes: out };
}
