import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, float, length, mix, positionGeometry, smoothstep, step, varying, vec3, vec4 } from 'three/tsl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { parkedLiners } from '../world/airfield';
import type { Land } from '../world/region';
import type { Airfield } from '../world/regionFormat';
import { clearTo, U, type V3 } from './light';
import { FIELD, Strips } from './regionRoads';

/** Цифры и буквы на торцах полосы: штрихи в клетке 2×4, как на настоящих. */
const GLYPHS: Record<string, number[][]> = {
  0: [[0, 0, 0, 4, 2, 4, 2, 0, 0, 0]], 1: [[1, 0, 1, 4, 0.3, 3.2]], 2: [[2, 0, 0, 0, 0, 0.6, 2, 2.6, 2, 4, 0, 4, 0, 3.2]], 3: [[0, 0, 2, 0, 2, 4, 0, 4], [0.5, 2, 2, 2]], 4: [[1.5, 0, 1.5, 4, 0, 1.3, 2, 1.3]],
  5: [[0, 0, 2, 0, 2, 2.3, 0, 2.3, 0, 4, 2, 4]], 6: [[2, 4, 0, 4, 0, 0, 2, 0, 2, 2.2, 0, 2.2]], 7: [[0, 4, 2, 4, 0.7, 0]], 8: [[0, 0, 0, 4, 2, 4, 2, 0, 0, 0], [0, 2, 2, 2]], 9: [[0, 0, 2, 0, 2, 4, 0, 4, 0, 1.8, 2, 1.8]],
  L: [[0, 4, 0, 0, 2, 0]], R: [[0, 0, 0, 4, 2, 4, 2, 2, 0, 2], [0.9, 2, 2, 0]],
};

type Lamp = [x: number, y: number, z: number, r: number, g: number, b: number];

/** Полосы, рулёжки, перроны, разметка, огни и стоянки с самолётами. */
export class AirfieldView {
  readonly group = new THREE.Group();

  constructor(land: Land, mat: THREE.Material) {
    const a = land.info.airfield, H = (x: number, z: number) => land.heightAt(x, z), main = a.runways[0]!, ox = (main.ax + main.bx) / 2, oz = (main.az + main.bz) / 2;
    const s = new Strips(ox, oz, H), lamps: Lamp[] = [];
    for (const p of a.aprons) s.polygon(p, FIELD.apron);
    for (const t of a.taxiways) s.ribbon(t.line, 0, t.line.length / 2, FIELD.taxiway, t.width, false, 45);
    for (const r of a.runways) s.ribbon([r.ax, r.az, r.bx, r.bz], 0, 2, r.paved === 'concrete' ? FIELD.runway : FIELD.asphalt, r.width + 14, false, 45);
    for (const t of a.taxiways) if (t.width > 8) s.ribbon(t.line, 0, t.line.length / 2, FIELD.yellow, 0.35, false, 45);
    for (const r of a.runways) this.runway(s, r, lamps, H);
    for (const t of a.taxiways) this.blue(t, lamps, H, a);
    // Полоса аэропорта и Боралдай далеко друг от друга, но всё это один вызов отрисовки.
    const g = s.geometry(9000);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.position.set(ox, 0, oz); m.receiveShadow = true; m.renderOrder = 2;
    this.group.add(m, sparks(lamps), liners(parkedLiners(a), H));
    this.group.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
  }

  private runway(s: Strips, r: Airfield['runways'][number], lamps: Lamp[], H: (x: number, z: number) => number): void {
    const len = Math.hypot(r.bx - r.ax, r.bz - r.az), tx = (r.bx - r.ax) / len, tz = (r.bz - r.az) / len, big = len > 3000, W = r.width;
    // Точка: along от начала полосы, side вправо от оси.
    const at = (along: number, side: number): [number, number] => [r.ax + tx * along - tz * side, r.az + tz * along + tx * side];
    const bar = (a0: number, a1: number, side: number, width: number) => { const p = at(a0, side), q = at(a1, side); s.ribbon([...p, ...q], 0, 2, FIELD.white, width, false, 45); };
    for (let d = 90; d < len - 110; d += 50) bar(d, d + 30, 0, big ? 0.9 : 0.5);
    if (big) for (const k of [-1, 1]) bar(6, len - 6, k * (W / 2 - 1.5), 0.9);
    for (const end of [0, 1]) {
      const A = (d: number) => (end ? len - d : d), dir = end ? -1 : 1, rows = big ? 6 : 4;
      for (const k of [-1, 1]) {
        for (let i = 0; i < rows; i++) bar(A(8), A(38), k * (3 + i * (W / 2 - 5) / rows), 1.8);
        if (big) { bar(A(400), A(460), k * 11, 8); for (const [d, n] of [[150, 3], [300, 2], [600, 2], [750, 1], [900, 1]] as const) for (let i = 0; i < n; i++) bar(A(d), A(d + 22.5), k * (9 + i * 3.6), 2.6); }
      }
      // Номер читается с захода: верх цифр смотрит вдоль полосы.
      const mark = r.marks[end]!, u = big ? 3.1 : 2.2, digits = mark.replace(/[LR]/, ''), letter = mark.slice(digits.length);
      const write = (text: string, from: number) => { const step = u * 3.1, x0 = -((text.length - 1) * step + u * 2) / 2; [...text].forEach((ch, i) => { for (const stroke of GLYPHS[ch] ?? []) { const p: number[] = []; for (let q = 0; q < stroke.length; q += 2) p.push(...at(A(from + stroke[q + 1]! * u), dir * (x0 + i * step + stroke[q]! * u))); s.ribbon(p, 0, p.length / 2, FIELD.white, u * 0.36, false, 45); } }); };
      write(digits, letter ? 62 : 50); if (letter) write(letter, 44);
      // Огни: зелёный порог, красный конец, огни приближения, два белых ряда по краям.
      for (let k = -W / 2; k <= W / 2 + 0.1; k += W / 14) { const [x, z] = at(A(-3), k); lamps.push([x, H(x, z) + 0.5, z, 0.1, 1, 0.35]); const [x2, z2] = at(A(-1), k); if (Math.abs(k) > W / 5) lamps.push([x2, H(x2, z2) + 0.4, z2, 1, 0.08, 0.05]); }
      if (big) for (let d = 60; d <= 900; d += 30) for (const k of d === 300 ? [-12, -9, -6, -3, 0, 3, 6, 9, 12] : [-1.4, 0, 1.4]) { const [x, z] = at(A(-d), k); lamps.push([x, H(x, z) + 1.6, z, 1, 0.93, 0.8]); }
      // Указатель глиссады слева от полосы: по нему видно, выше вы или ниже. Угол считает шейдер.
      if (big) for (let i = 0; i < 4; i++) { const [x, z] = at(A(420), dir * -(W / 2 + 15 + i * 9)); lamps.push([x, H(x, z) + 1, z, -(i + 1), tx * dir, tz * dir]); }
    }
    for (let d = 0; d <= len; d += 60) for (const k of [-1, 1]) { const [x, z] = at(d, k * (W / 2 + 1.5)); lamps.push([x, H(x, z) + 0.5, z, 1, 0.92, 0.75]); }
  }
  private blue(t: Airfield['taxiways'][number], lamps: Lamp[], H: (x: number, z: number) => number, a: Airfield): void {
    if (t.width < 12) return;
    const p = t.line;
    for (let i = 2; i < p.length; i += 2) {
      const dx = p[i]! - p[i - 2]!, dz = p[i + 1]! - p[i - 1]!, l = Math.hypot(dx, dz);
      for (let d = 20; d < l; d += 60) for (const k of [-1, 1]) {
        const x = p[i - 2]! + (dx * d) / l + (dz / l) * k * (t.width / 2 + 1), z = p[i - 1]! + (dz * d) / l - (dx / l) * k * (t.width / 2 + 1);
        // На самой полосе синих огней нет.
        if (a.runways.some((r) => { const n = Math.hypot(r.bx - r.ax, r.bz - r.az); return Math.abs((x - r.ax) * -(r.bz - r.az) + (z - r.az) * (r.bx - r.ax)) / n < r.width / 2 + 6; })) continue;
        lamps.push([x, H(x, z) + 0.4, z, 0.06, 0.2, 1]);
      }
    }
  }
}

/** Огни аэродрома. Днём еле видны, в смоге и ночью ведут к полосе. */
function sparks(lamps: Lamp[]): THREE.Mesh {
  const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(2, 2), at = new Float32Array(lamps.length * 3), tint = new Float32Array(lamps.length * 3);
  lamps.forEach((l, i) => { at.set(l.slice(0, 3), i * 3); tint.set(l.slice(3), i * 3); });
  g.setAttribute('position', quad.getAttribute('position')); g.setIndex(quad.getIndex());
  g.setAttribute('iLamp', new THREE.InstancedBufferAttribute(at, 3)); g.setAttribute('iTint', new THREE.InstancedBufferAttribute(tint, 3));
  g.instanceCount = lamps.length;
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const l = attribute<'vec3'>('iLamp', 'vec3'), c = attribute<'vec3'>('iTint', 'vec3'), away = l.sub(cameraPosition), d = away.length(), q = positionGeometry.xy;
  const on = smoothstep(0.02, 0.4, U.night).max(U.veil.mul(0.8)).max(0.14), size = float(0.28).add(d.mul(0.0011));
  mat.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(l, 1)).add(vec4(q.mul(size), size.mul(1.5), 0)));
  // Глиссада 3°: чем ниже самолёт, тем больше красных из четырёх.
  const papi = step(c.x, -0.5), slope = away.y.negate().div(max1(away.xz.length())), limit = c.x.negate().mul(0.0085).add(0.0312), white = smoothstep(limit.sub(0.0008), limit.add(0.0008), slope), ahead = step(0, away.x.mul(c.y).add(away.z.mul(c.z)));
  const colour = mix(c, mix(vec3(1, 0.05, 0.03), vec3(1, 0.96, 0.9), white).mul(ahead), papi) as unknown as V3, r = length(varying(q));
  mat.colorNode = varying(colour).mul(3);
  mat.opacityNode = smoothstep(1, 0.05, r).mul(varying(clearTo(l as unknown as V3).pow(0.45).mul(on.max(papi.mul(0.8)))));
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false; m.renderOrder = 5;
  return m;
}
const max1 = (v: THREE.Node<'float'>) => v.max(1);

/** Пассажирский самолёт без марки: фюзеляж, крылья, хвост, двигатели. */
function liner(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [], tint = (g: THREE.BufferGeometry, c: number, livery = 0) => {
    const q = g.index ? g.toNonIndexed() : g, n = q.getAttribute('position').count, col = new THREE.Color(c), a = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) a.set([col.r, col.g, col.b, livery], i * 4);
    q.deleteAttribute('uv'); q.setAttribute('paint', new THREE.BufferAttribute(a, 4)); parts.push(q);
  };
  const lathe = (p: number[][], seg = 16) => new THREE.LatheGeometry(p.map(([r, y]) => new THREE.Vector2(r!, y!)), seg).rotateX(Math.PI / 2);
  // Нос на +Z, длина 38 м, пол фюзеляжа на высоте двух метров.
  tint(lathe([[0.01, -19], [0.5, -17.6], [1.35, -13], [1.95, -7], [1.95, 13], [1.8, 15.6], [1.3, 17.6], [0.6, 18.7], [0.01, 19]]).translate(0, 3.9, 0), 0xe6e7e8);
  const wing = (span: number, root: number, tip: number, sweep: number, thick: number, dih: number) => {
    const s = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(span, -sweep), new THREE.Vector2(span, -sweep - tip), new THREE.Vector2(0, -root)]);
    const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false }).rotateX(Math.PI / 2), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) { const k = p.getX(i) / span; p.setY(i, p.getY(i) * (1 - k * 0.7) + dih * p.getX(i)); }
    g.computeVertexNormals(); return g;
  };
  // Shape лежит в плоскости XY; после поворота её Y стал Z.
  const both = (g: THREE.BufferGeometry, x: number, y: number, z: number, c: number) => { const l = g.clone().translate(x, y, z), r = g.clone().scale(-1, 1, 1).translate(-x, y, z), i = r.index; if (i) { const a = i.array; for (let k = 0; k < a.length; k += 3) { const t = a[k]!; a[k] = a[k + 1]!; a[k + 1] = t; } } else { const f = r.getAttribute('position'), n = r.getAttribute('normal'); for (const q of [f, n]) for (let k = 0; k < q.count; k += 3) { const v = [q.getX(k), q.getY(k), q.getZ(k)]; q.setXYZ(k, q.getX(k + 1), q.getY(k + 1), q.getZ(k + 1)); q.setXYZ(k + 1, v[0]!, v[1]!, v[2]!); } } tint(l, c); tint(r, c); };
  both(wing(16, 6.4, 1.6, 8, 0.7, 0.09), 1.4, 3.1, 4.6, 0xb9bdc2);
  both(wing(6, 3.6, 1.2, 3.4, 0.35, 0.1), 0.5, 4.9, -13.4, 0xc6c9cc);
  const fin = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(6.6, 5.2), new THREE.Vector2(6.8, 7.4), new THREE.Vector2(0, 6)]), { depth: 0.35, bevelEnabled: false }).rotateZ(Math.PI / 2).rotateY(-Math.PI / 2);
  tint(fin.translate(0.17, 5.4, -11.8), 0xffffff, 1);
  for (const k of [-1, 1]) {
    tint(new THREE.CylinderGeometry(1.05, 0.75, 3.8, 14).rotateX(Math.PI / 2).translate(k * 5.6, 2.15, 4.2), 0xd7d9db); tint(new THREE.CircleGeometry(0.95, 14).translate(k * 5.6, 2.15, 6.13), 0x111214);
    tint(new THREE.CylinderGeometry(0.55, 0.55, 0.6, 10).rotateZ(Math.PI / 2).translate(k * 3, 0.55, -1.2), 0x151515); tint(new THREE.BoxGeometry(0.22, 2.2, 0.22).translate(k * 2.8, 1.6, -1.2), 0x777a7d);
  }
  tint(new THREE.CylinderGeometry(0.4, 0.4, 0.5, 10).rotateZ(Math.PI / 2).translate(0, 0.4, 13.4), 0x151515); tint(new THREE.BoxGeometry(0.16, 1.8, 0.16).translate(0, 1.3, 13.4), 0x777a7d);
  // Кабина и ряд окон.
  tint(new THREE.BoxGeometry(2.5, 0.62, 0.9).translate(0, 4.75, 17), 0x0b0d10);
  for (const k of [-1, 1]) for (let i = 0; i < 24; i++) tint(new THREE.PlaneGeometry(0.28, 0.4).rotateY((k * Math.PI) / 2).translate(k * 1.965, 4.25, 12.4 - i * 1.02), 0x15181c);
  return mergeGeometries(parts)!;
}

function liners(list: { x: number; z: number; yaw: number }[], H: (x: number, z: number) => number): THREE.Mesh {
  const base = liner(), g = new THREE.InstancedBufferGeometry(), at = new Float32Array(list.length * 4), look = new Float32Array(list.length * 3), c = new THREE.Color();
  for (const [name, a] of Object.entries(base.attributes)) g.setAttribute(name, a);
  // Хвосты вымышленных цветов.
  list.forEach((s, i) => { at.set([s.x, H(s.x, s.z), s.z, s.yaw], i * 4); c.setHex([0x1d6f8f, 0x9c2f2a, 0x2d3e73, 0xc98a1b, 0x3b7a4b][i % 5]!); look.set([c.r, c.g, c.b], i * 3); });
  g.setAttribute('iAt', new THREE.InstancedBufferAttribute(at, 4)); g.setAttribute('iTail', new THREE.InstancedBufferAttribute(look, 3));
  g.instanceCount = list.length;
  const mid = list[0] ?? { x: 0, z: 0 };
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(mid.x, H(mid.x, mid.z), mid.z), 900);
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0.1, roughness: 0.34 }), p = attribute<'vec4'>('iAt', 'vec4'), paint = attribute<'vec4'>('paint', 'vec4'), s = THREE.TSL.sin(p.w), k = THREE.TSL.cos(p.w), turn = (v: V3): V3 => vec3(v.x.mul(k).add(v.z.mul(s)), v.y, v.z.mul(k).sub(v.x.mul(s)));
  mat.positionNode = turn(positionGeometry as unknown as V3).add(p.xyz);
  mat.normalNode = THREE.TSL.transformNormalToView(varying(turn(THREE.TSL.normalGeometry as unknown as V3)).normalize());
  mat.colorNode = varying(mix(paint.rgb, attribute<'vec3'>('iTail', 'vec3'), paint.w));
  const m = new THREE.Mesh(g, mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}
