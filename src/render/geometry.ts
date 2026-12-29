import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Красит геометрию в один цвет через вершины и убирает лишние атрибуты: так части сливаются в один меш. */
export function tint(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(data, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return g;
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts);
  if (!g) throw new Error('Геометрии не совместимы для слияния');
  for (const p of parts) p.dispose();
  return g;
}

export function box(sx: number, sy: number, sz: number, x: number, y: number, z: number, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  return tint(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z), color);
}

/** Брус между двумя точками. */
export function beam(a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const dir = b.clone().sub(a);
  const g = new THREE.BoxGeometry(w, h, dir.length());
  const m = new THREE.Matrix4().lookAt(b, a, new THREE.Vector3(1, 0, 0));
  g.applyMatrix4(m).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return tint(g, color);
}
