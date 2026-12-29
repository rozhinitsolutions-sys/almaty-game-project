// Карту расширили и скачали заново в отдельную папку: node tools/keep-ids.mjs <папка>
// Номера улиц и домов при закачке раздаются по порядку, а на них завязаны развязки и узнаваемые здания.
// Скрипт узнаёт прежние объекты по геометрии, возвращает им старые номера и кладёт результат в tools/raw.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';

const from = process.argv[2], RAW = 'tools/raw';
if (!from) throw new Error('Нужна папка с новой закачкой');
const read = (dir, kind) => JSON.parse(gunzipSync(readFileSync(`${dir}/${kind}.json.gz`)));
const KINDS = ['segment', 'building', 'building_part'], old = {}, now = {}, id = new Map();
let top = 0;
const link = (a, b) => { if (id.has(a) && id.get(a) !== b) throw new Error(`номер ${a} подошёл дважды`); id.set(a, b); };
for (const kind of KINDS) {
  old[kind] = read(RAW, kind); now[kind] = read(from, kind);
  const by = new Map(), key = (r) => JSON.stringify([r.g, r.class, r.level]);
  for (const r of now[kind]) { const k = key(r), l = by.get(k); if (l) l.push(r); else by.set(k, [r]); }
  let lost = 0;
  for (const r of old[kind]) {
    const q = by.get(key(r))?.shift();
    if (!q) { lost++; continue; }
    link(q.id, r.id);
    r.connectors?.forEach((c, i) => link(q.connectors[i][0], c[0]));
    r.banned?.forEach((b, i) => { if (q.banned?.length === r.banned.length) link(q.banned[i], b); });
    if (r.of !== undefined) link(q.of, r.of);
  }
  for (const r of old[kind]) for (const n of [r.id, r.of ?? 0, ...(r.connectors ?? []).map((c) => c[0]), ...(r.banned ?? [])]) top = Math.max(top, n);
  console.log(`${kind}: было ${old[kind].length}, стало ${now[kind].length}, не узнано ${lost}`);
}
const map = (n) => { let v = id.get(n); if (v === undefined) id.set(n, (v = ++top)); return v; };
for (const kind of KINDS) {
  for (const r of now[kind]) {
    r.id = map(r.id);
    if (r.of !== undefined) r.of = map(r.of);
    if (r.connectors) r.connectors = r.connectors.map(([c, at]) => [map(c), at]);
    if (r.banned) r.banned = r.banned.map(map);
  }
  if (new Set(now[kind].map((r) => r.id)).size !== now[kind].length) throw new Error(`${kind}: номера повторяются`);
  writeFileSync(`${RAW}/${kind}.json.gz`, gzipSync(JSON.stringify(now[kind]), { level: 9 }));
}
for (const kind of ['water', 'land', 'land_use', 'infrastructure', 'dem']) if (existsSync(`${from}/${kind}.json.gz`)) copyFileSync(`${from}/${kind}.json.gz`, `${RAW}/${kind}.json.gz`);
