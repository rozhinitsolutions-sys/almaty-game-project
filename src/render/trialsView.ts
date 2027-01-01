import * as THREE from 'three/webgpu';
import { CONFIG } from '../config';
import type { Trial, Trials } from '../sim/trials';
import { arch, metal, repaint } from './raceView';

const T = CONFIG.trials;
/** Что написано на воротах. */
const label = (t: Trial, end: boolean): string => (end ? 'ФИНИШ' : t.kind === 'radar' ? 'РАДАР' : t.kind === 'drift' ? 'ЗАНОС' : 'ВПРИТИРКУ');

/** Ворота испытаний: одни и те же несколько арок переезжают к ближайшим местам. */
export class TrialsView {
  readonly group = new THREE.Group();
  private readonly trials: Trials;
  private readonly arches: { gate: THREE.Group; trial: number; end: boolean }[] = [];
  private tick = 0;
  constructor(trials: Trials) {
    this.trials = trials;
    const steel = metal();
    for (let i = 0; i <= T.show; i++) { const gate = arch('', steel, 8); gate.visible = false; this.group.add(gate); this.arches.push({ gate, trial: -1, end: i === T.show }); }
  }
  private place(k: number, t: Trial | null): void {
    const a = this.arches[k]!, g = t ? (a.end ? t.end : t.gate) : null;
    a.gate.visible = g !== null;
    if (!g || !t || a.trial === t.i) return;
    a.trial = t.i;
    repaint(a.gate, label(t, a.end), g.half);
    a.gate.position.set(g.x, g.y, g.z); a.gate.rotation.y = g.yaw + Math.PI;
  }
  private readonly near: (Trial | null)[] = Array.from({ length: T.show }, () => null);
  /** x, z: где сейчас игрок. Раз в несколько кадров выбирает ближайшие. */
  update(x: number, z: number): void {
    if (this.tick-- > 0) return;
    this.tick = 20;
    const { trials, near } = this;
    near.fill(null);
    for (const t of trials.list) {
      const d = Math.hypot(t.gate.x - x, t.gate.z - z);
      if (d > T.far) continue;
      for (let i = 0, c: Trial | null = t; i < near.length && c; i++) { const o: Trial | null = near[i]!; if (!o || Math.hypot(o.gate.x - x, o.gate.z - z) > Math.hypot(c.gate.x - x, c.gate.z - z)) { near[i] = c; c = o; } }
    }
    // Арка, которая уже стоит где надо, не переезжает: меньше перерисовок.
    for (let i = 0; i < near.length; i++) { const a = this.arches[i]!, j = near.findIndex((t) => t?.i === a.trial); if (j >= 0 && j !== i) { const t = near[i]!; near[i] = near[j]!; near[j] = t; } }
    for (let i = 0; i < near.length; i++) this.place(i, near[i]!);
    this.place(T.show, trials.active);
  }
}
