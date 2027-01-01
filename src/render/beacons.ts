import * as THREE from 'three/webgpu';
import { cameraPosition, positionGeometry, positionWorld, smoothstep, varying, vec3 } from 'three/tsl';
import { U } from './light';

const LOW = 1.5, TALL = 60;
/** Жёлтый, одинаково заметный днём и ночью. */
export const sunTone = () => vec3(1, 0.56, 0.05).mul(U.sky.y.mul(1.7).add(0.4));
/** Метки «сюда»: светлый круг на земле и столб света издалека. */
export class Beacons {
  readonly group = new THREE.Group();
  private readonly rings: THREE.Group[] = [];
  private n = 0;
  constructor(count: number) {
    const y = varying(positionGeometry).y, far = positionWorld.xz.sub(cameraPosition.xz).length();
    const glow = (opacity: (h: typeof y) => unknown): THREE.MeshBasicNodeMaterial => { const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }); m.colorNode = sunTone(); m.opacityNode = opacity(y) as never; return m; };
    // Низкая стенка заходит под землю: на уклоне круг остаётся замкнутым. Вблизи почти прозрачна, чтобы не закрывать улицу.
    const wall = glow((h) => h.div(LOW).oneMinus().clamp(0, 1).pow(1.8).mul(smoothstep(5, 26, far).mul(0.42).add(0.1))), pole = glow((h) => h.div(TALL).oneMinus().pow(1.5).mul(smoothstep(30, 110, far)).mul(0.5));
    const low = new THREE.CylinderGeometry(1, 1, LOW + 1.5, 40, 1, true).translate(0, (LOW - 1.5) / 2, 0), tall = new THREE.CylinderGeometry(1.3, 1.3, TALL, 16, 1, true).translate(0, TALL / 2, 0);
    for (let i = 0; i < count; i++) { const g = new THREE.Group(), a = new THREE.Mesh(low, wall), b = new THREE.Mesh(tall, pole); a.renderOrder = b.renderOrder = 7; g.add(a, b); g.visible = false; this.rings.push(g); this.group.add(g); }
  }
  get free(): number { return this.rings.length - this.n; }
  begin(): void { this.n = 0; }
  put(p: { x: number; y: number; z: number }, r: number): void { const g = this.rings[this.n++]; if (!g) return; g.visible = true; g.position.set(p.x, p.y, p.z); g.children[0]!.scale.set(r, 1, r); }
  end(): void { for (let i = this.n; i < this.rings.length; i++) this.rings[i]!.visible = false; }
}
