import * as THREE from 'three/webgpu';
import { CONFIG } from '../config';
import type { Missions } from '../sim/missions';
import { Beacons, sunTone } from './beacons';

const M = CONFIG.missions;
/** Метки миссий: светлый круг на земле со столбом издалека и стрелка над машиной, за которой гонимся. */
export class MissionView {
  readonly group = new THREE.Group();
  private readonly beacons = new Beacons(M.ahead);
  private readonly arrow: THREE.Mesh;
  private readonly missions: Missions;
  private tick = 0; private time = 0; private version = -1;

  constructor(missions: Missions) {
    this.missions = missions;
    const solid = new THREE.MeshBasicNodeMaterial({ fog: false }); solid.colorNode = sunTone();
    this.arrow = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.85, 4).rotateX(Math.PI), solid); this.arrow.visible = false;
    this.group.add(this.beacons.group, this.arrow);
  }

  /** x, z: где игрок. */
  update(dt: number, x: number, z: number): void {
    const { missions: m, arrow } = this, { rival } = m, s = m.plan;
    this.time += dt;
    arrow.visible = m.running && rival.on && rival.solid;
    if (arrow.visible) { arrow.position.set(rival.pos.x, rival.pos.y + rival.car.spec.roof + 1 + Math.sin(this.time * 4) * 0.12, rival.pos.z); arrow.rotation.y = this.time * 1.8; }
    if (this.tick-- > 0 && this.version === m.version) return;
    this.tick = 20; this.version = m.version;
    const b = this.beacons;
    b.begin();
    if (m.on) { const p = m.mark; if (p && s!.do !== 'catch') b.put(p, s!.do === 'foot' ? 1.4 : s!.do === 'land' ? s!.r! : s!.do === 'fly' ? 14 : s!.stop ? 4.5 : 6); } else if (m.phase === 'idle') {
      for (const q of m.list) if (b.free > 0 && !q.stars && m.open(q.i) && Math.hypot(q.start.x - x, q.start.z - z) < M.seen) b.put(q.start, 3);
    }
    b.end();
  }
}
