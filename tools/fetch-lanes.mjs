// Полосы указаны почти только у главных улиц, поэтому жилые не запрашиваются. Прервали: повторный запуск продолжит.
// Число полос, ширина и разметка улиц из полного OpenStreetMap: npm run map:lanes
// В Overture этих полей нет, зато есть номер каждой улицы в OSM. Архив planet.osm.pbf на AWS весит 96 ГБ, но улицы в нём
// лежат по порядку номеров: нужные куски находятся делением пополам, целиком он не скачивается.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync, inflateSync } from 'node:zlib';
import { parquetMetadata, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { FETCH, RELEASE, metersToLonLat, packLine } from './map-config.ts';

const HOST = 'https://overturemaps-us-west-2.s3.amazonaws.com/', PLANET = 'https://osm-pds.s3.amazonaws.com/planet-latest.osm.pbf';
const KEEP = /^(lanes|width|est_width|oneway|highway|name|lit|surface|cycleway|sidewalk|parking|turn:lanes|busway|placement|maxspeed|divider|lane_markings)(:|$)/;
const t0 = Date.now(), log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}с`, ...a);
let bytes = 0;
async function range(url, start, end) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
      if (r.status !== 206) throw new Error(`${r.status} ${url}`);
      const b = await r.arrayBuffer(); bytes += b.byteLength; return b;
    } catch (e) { if (attempt >= 4) throw e; await new Promise((ok) => setTimeout(ok, 400 * 2 ** attempt)); }
  }
}
async function pool(items, size, work) { let next = 0; await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) await work(items[next++]); })); }

/** Номер в OSM для каждой нашей улицы: строки сходятся по одинаковой геометрии. */
async function wayIds() {
  const raw = JSON.parse(gunzipSync(readFileSync('tools/raw/segment.json.gz'))), mine = new Map();
  for (const r of raw) if (r.subtype === 'road' && r.t === 'LineString' && /^(motorway|trunk|primary|secondary|tertiary|unclassified)/.test(r.class)) mine.set(JSON.stringify(r.g), r.id);
  const [west, south] = metersToLonLat(FETCH.x0, FETCH.z1), [east, north] = metersToLonLat(FETCH.x1, FETCH.z0);
  const list = await (await fetch(`${HOST}?list-type=2&prefix=release/${RELEASE}/theme=transportation/type=segment/`)).text(), out = new Map();
  await pool([...list.matchAll(/<Key>([^<]*)<\/Key>.*?<Size>(\d+)/g)].map((m) => ({ url: HOST + m[1], size: +m[2] })), 8, async (f) => {
    const tail = await range(f.url, f.size - 8, f.size), metadata = parquetMetadata(await range(f.url, f.size - 8 - new DataView(tail).getUint32(0, true), f.size));
    let rowStart = 0;
    for (const g of metadata.row_groups) {
      const count = Number(g.num_rows), stat = (k) => g.columns.find((c) => c.meta_data.path_in_schema.join('.') === `bbox.${k}`).meta_data.statistics;
      if (stat('xmin').min_value <= east && stat('xmax').max_value >= west && stat('ymin').min_value <= north && stat('ymax').max_value >= south) {
        const file = { byteLength: f.size, slice: (a, b = f.size) => range(f.url, a, b) };
        for (const r of await parquetReadObjects({ file, metadata, compressors, rowStart, rowEnd: rowStart + count, columns: ['geometry', 'sources'] })) {
          if (r.geometry?.type !== 'LineString') continue;
          const id = mine.get(JSON.stringify(packLine(r.geometry.coordinates))); if (id === undefined) continue;
          const w = (r.sources ?? []).map((s) => /^w(\d+)/.exec(s.record_id ?? '')?.[1]).find(Boolean); if (w) out.set(id, +w);
        }
      }
      rowStart += count;
    }
  });
  log(`улиц у нас ${mine.size}, с номером OSM ${out.size}`);
  return out;
}

// Разбор protobuf: ровно то, что нужно для улиц.
function* fields(b, p = 0, end = b.length) {
  const varint = () => { let v = 0, m = 1, c; do { c = b[p++]; v += (c & 127) * m; m *= 128; } while (c & 128); return v; };
  while (p < end) {
    const k = varint(), type = k & 7;
    if (type === 0) yield [k >>> 3, varint()];
    else if (type === 2) { const n = varint(); yield [k >>> 3, b.subarray(p, p + n)]; p += n; }
    else if (type === 1) p += 8; else if (type === 5) p += 4; else throw new Error('pbf');
  }
}
const packed = (b) => { const o = []; let p = 0; while (p < b.length) { let v = 0, m = 1, c; do { c = b[p++]; v += (c & 127) * m; m *= 128; } while (c & 128); o.push(v); } return o; };
const MARK = Buffer.from('\n\x07OSMData', 'latin1');

/** Первый целый кусок архива не раньше заданного места. */
async function blockAt(at, size) {
  let buf = Buffer.from(await range(PLANET, at, Math.min(size, at + 160000))), i = buf.indexOf(MARK);
  while (i < 4) { if (at + buf.length >= size) return null; buf = Buffer.concat([buf, Buffer.from(await range(PLANET, at + buf.length, Math.min(size, at + buf.length + 400000)))]); i = buf.indexOf(MARK, i < 0 ? 0 : i + 1); }
  const head = buf.readUInt32BE(i - 4); let len = 0;
  for (const [f, v] of fields(buf.subarray(i, i + head))) if (f === 3) len = v;
  const from = i + head, need = from + len;
  if (buf.length < need) buf = Buffer.concat([buf, Buffer.from(await range(PLANET, at + buf.length, at + need))]);
  let data; for (const [f, v] of fields(buf.subarray(from, need))) { if (f === 3) data = inflateSync(v); else if (f === 1) data = v; }
  if (!data) throw new Error('кусок сжат незнакомым способом');
  let kind = 'n', first = Infinity, last = -1; const ways = [], strings = [];
  for (const [f, v] of fields(data)) {
    if (f === 1) for (const [g, s] of fields(v)) { if (g === 1) strings.push(s); }
    if (f === 2) for (const [g, w] of fields(v)) { if (g === 3) { kind = 'w'; ways.push(w); } else if (g === 4) kind = 'r'; }
  }
  const idOf = (w) => { for (const [f, v] of fields(w)) if (f === 1) return v; return 0; };
  if (kind === 'w') { first = idOf(ways[0]); last = idOf(ways.at(-1)); }
  return { start: at + i - 4, end: at + need, kind, first, last, ways, strings, idOf };
}

const ids = await wayIds(), wanted = [...new Set(ids.values())].sort((a, b) => a - b), found = new Map();
const CACHE = 'tools/raw/.lanes-cache.json';
if (existsSync(CACHE)) for (const [k, v] of JSON.parse(readFileSync(CACHE, 'utf8'))) found.set(k, v);
const size = +(await fetch(PLANET, { method: 'HEAD' })).headers.get('content-length');
let busy = 0, probes = 0; const queue = [];
const slot = async (f) => { if (busy >= 20) await new Promise((r) => queue.push(r)); busy++; try { return await f(); } finally { busy--; queue.shift()?.(); } };
/** Улицы list лежат между местами lo и hi; номера на краях нужны, чтобы угадывать место, а не делить вслепую. */
async function seek(list, lo, hi, idLo, idHi, depth = 0) {
  if (!list.length || lo >= hi || depth > 60) return;
  const mid = list[list.length >> 1], guess = idLo >= 0 && idHi > idLo && depth % 3 ? lo + (hi - lo) * Math.min(0.98, Math.max(0.0, (mid - idLo) / (idHi - idLo))) - 60000 : (lo + hi) / 2;
  let at = Math.floor(Math.max(lo, Math.min(hi - 1, guess)));
  if (hi - lo < 260000) at = lo;
  const b = await slot(() => { probes++; return blockAt(at, size); });
  if (!b || b.start >= hi) return at === lo ? undefined : seek(list, lo, at, idLo, idHi, depth + 1);
  if (b.kind === 'n') return seek(list, b.end, hi, -1, idHi, depth + 1);
  if (b.kind === 'r') return at === lo ? undefined : seek(list, lo, at, idLo, -1, depth + 1);
  const here = new Set(list.filter((v) => v >= b.first && v <= b.last));
  if (here.size) for (const w of b.ways) {
    const id = b.idOf(w); if (!here.has(id)) continue;
    let k = [], v = []; for (const [f, q] of fields(w)) { if (f === 2) k = packed(q); else if (f === 3) v = packed(q); }
    const tags = {}; k.forEach((s, i) => { const key = b.strings[s].toString(); if (KEEP.test(key)) tags[key] = b.strings[v[i]].toString(); });
    found.set(id, tags);
  }
  // Дальше нужны только края куска: сами данные отпускаем, иначе рекурсия удержит в памяти всё просмотренное.
  b.ways = b.strings = null;
  await Promise.all([at === lo ? null : seek(list.filter((v) => v < b.first), lo, b.start, idLo, b.first, depth + 1), seek(list.filter((v) => v > b.last), b.end, hi, b.last, idHi, depth + 1)]);
}
const timer = setInterval(() => { writeFileSync(CACHE, JSON.stringify([...found])); log(`найдено ${found.size} из ${wanted.length}, обращений ${probes}, скачано ${(bytes / 1e6).toFixed(0)} МБ`); }, 15000);
await seek(wanted.filter((v) => !found.has(v)), 0, size, -1, -1);
clearInterval(timer);
rmSync(CACHE, { force: true });
const out = {}; for (const [id, w] of ids) if (found.has(w)) out[id] = found.get(w);
writeFileSync('tools/raw/lanes.json.gz', gzipSync(JSON.stringify(out), { level: 9 }));
const all = Object.values(out), has = (k) => all.filter((t) => t[k] !== undefined).length;
log(`улиц ${all.length}: полосы ${has('lanes')}, ширина ${has('width')}, повороты по полосам ${has('turn:lanes')}, тротуары ${has('sidewalk')}, парковка ${all.filter((t) => Object.keys(t).some((k) => k.startsWith('parking'))).length}; обращений ${probes}, скачано ${(bytes / 1e6).toFixed(0)} МБ`);
