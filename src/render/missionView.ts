import * as THREE from 'three/webgpu';
import { cameraPosition, positionGeometry, positionWorld, smoothstep, varying, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import type { Missions } from '../sim/missions';
import type { Pose } from '../world/types';
import { U } from './light';

const M = CONFIG.missions, LOW = 1.5, TALL = 60;
/** Метки миссий: светлый круг на земле со столбом издалека и стрелка над машиной, за которой гонимся. */
export class MissionView {
  readonly group = new THREE.Group();
  private readonly rings: THREE.Group[] = [];
  private readonly arrow: THREE.Mesh;
  private readonly missions: Missions;
  private tick = 0; private time = 0; private version = -1;

  constructor(missions: Missions) {
    this.missions = missions;
    const sun = vec3(1, 0.56, 0.05), light = U.sky.y.mul(1.7).add(0.4), y = varying(positionGeometry).y, far = positionWorld.xz.sub(cameraPosition.xz).length();
    const glow = (opacity: (h: typeof y) => unknown): THREE.MeshBasicNodeMaterial => { const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }); m.colorNode = sun.mul(light); m.opacityNode = opacity(y) as never; return m; };
    // Низкая стенка заходит под землю: на уклоне круг остаётся замкнутым. Вблизи почти прозрачна, чтобы не закрывать улицу.
    const wall = glow((h) => h.div(LOW).oneMinus().clamp(0, 1).pow(1.8).mul(smoothstep(5, 26, far).mul(0.42).add(0.1))), pole = glow((h) => h.div(TALL).oneMinus().pow(1.5).mul(smoothstep(30, 110, far)).mul(0.5));
    const low = new THREE.CylinderGeometry(1, 1, LOW + 1.5, 40, 1, true).translate(0, (LOW - 1.5) / 2, 0), tall = new THREE.CylinderGeometry(1.3, 1.3, TALL, 16, 1, true).translate(0, TALL / 2, 0);
    for (let i = 0; i < M.ahead; i++) { const g = new THREE.Group(), a = new THREE.Mesh(low, wall), b = new THREE.Mesh(tall, pole); a.renderOrder = b.renderOrder = 7; g.add(a, b); g.visible = false; this.rings.push(g); this.group.add(g); }
    const solid = new THREE.MeshBasicNodeMaterial({ fog: false }); solid.colorNode = sun.mul(light);
    this.arrow = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.85, 4).rotateX(Math.PI), solid); this.arrow.visible = false;
    this.group.add(this.arrow);
  }

  private put(i: number, p: Pose, r: number): boolean { const g = this.rings[i]!; g.visible = true; g.position.set(p.x, p.y, p.z); g.children[0]!.scale.set(r, 1, r); return true; }

  /** x, z: где игрок. */
  update(dt: number, x: number, z: number): void {
    const { missions: m, arrow } = this, { rival } = m, s = m.plan;
    this.time += dt;
    arrow.visible = m.running && rival.on && rival.solid;
    if (arrow.visible) { arrow.position.set(rival.pos.x, rival.pos.y + rival.car.spec.roof + 1 + Math.sin(this.time * 4) * 0.12, rival.pos.z); arrow.rotation.y = this.time * 1.8; }
    if (this.tick-- > 0 && this.version === m.version) return;
    this.tick = 20; this.version = m.version;
    let n = 0;
    if (m.on) { const p = m.mark; if (p && s!.do !== 'catch') this.put(n++, p, s!.do === 'foot' ? 1.4 : s!.do === 'land' ? s!.r! : s!.do === 'fly' ? 14 : s!.stop ? 4.5 : 6); } else if (m.phase === 'idle') {
      for (const q of m.list) if (n < this.rings.length && !q.stars && m.open(q.i) && Math.hypot(q.start.x - x, q.start.z - z) < M.seen) this.put(n++, q.start, 3);
    }
    for (; n < this.rings.length; n++) this.rings[n]!.visible = false;
  }
}
