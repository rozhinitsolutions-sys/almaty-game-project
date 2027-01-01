import * as THREE from 'three/webgpu';
import { CONFIG } from '../config';
import type { Calls } from '../sim/calls';
import { Beacons } from './beacons';
import { crateGeometry, crateMaterial } from './heliView';

const C = CONFIG.calls, SEEN = 420;
/** Вызов города: метки дел, контейнеры у обочины. Пропавших людей рисует crowdView. */
export class CallView {
  readonly group = new THREE.Group();
  private readonly beacons = new Beacons(C.most + 1);
  private readonly crates: THREE.Mesh[] = [];
  private readonly calls: Calls;
  constructor(calls: Calls, noise: THREE.Texture) {
    this.calls = calls;
    const g = crateGeometry(), m = crateMaterial(noise);
    for (let i = 0; i < C.most; i++) { const c = new THREE.Mesh(g, m); c.castShadow = c.receiveShadow = true; c.visible = false; this.crates.push(c); }
    this.group.add(this.beacons.group, ...this.crates);
  }
  /** x, z: где игрок. */
  update(x: number, z: number): void {
    const { calls: q, beacons: b, crates } = this, on = q.on, box = on && !!q.plan.carry && !q.plan.hidden;
    b.begin();
    if (on) { if (q.load) b.put(q.base, 5); for (const i of q.items) if (i.found && !i.done && !i.by) b.put(i, 3.2); }
    b.end();
    for (let i = 0; i < crates.length; i++) { const c = crates[i]!, it = q.items[i]; c.visible = box && it !== undefined && !it.done && !it.by && Math.hypot(it.x - x, it.z - z) < SEEN; if (c.visible) { c.position.set(it!.x, it!.y, it!.z); c.rotation.y = it!.yaw; } }
  }
}
