import type { Guide } from '../sim/guide';
import type { Rally } from '../sim/rally';
import type { Trials } from '../sim/trials';
import { ofStreet } from '../world/places';
import type { Step } from '../world/route';

const $ = <T extends Element = HTMLElement>(id: string): T => document.getElementById(id) as unknown as T;
const far = (m: number): string => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`);
const ARROWS = {
  left: 'M31 42V24H16M23 14 12 24l11 10', right: 'M17 42V24h15M25 14l11 10-11 10', back: 'M33 42V20a9 9 0 0 0-18 0v14M7 27l8 9 8-9', straight: 'M24 42V9M14 19 24 8l10 11',
};
const sideOf = (s: Step): string => (Math.abs(s.turn) > 2.5 ? 'разворот' : s.turn > 0 ? 'налево' : 'направо');

/** Стрелка следующего поворота: в заезде до финиша, в зоне до её конца, иначе до выбранного места. DOM меняется, только когда меняется текст. */
export class NavHud {
  private readonly root = $('turn');
  private readonly text = new Map<string, string>();
  private readonly rally: Rally | null; private readonly guide: Guide | null; private readonly trials: Trials | null;
  /** Навигатор миссии: пока она идёт, ведёт он. */
  mission: Guide | null = null;
  /** Навигатор вызова города. */
  call: Guide | null = null;
  constructor(rally: Rally | null, guide: Guide | null, trials: Trials | null) { this.rally = rally; this.guide = guide; this.trials = trials; }
  private set(id: string, value: string): void { if (this.text.get(id) !== value) { this.text.set(id, value); $(id).textContent = value; } }

  update(driving: boolean): void {
    const { rally, trials } = this, guide = this.mission?.goal ? this.mission : this.call?.goal ? this.call : this.guide, race = rally?.goal ? rally : null, zone = !race && trials?.active ? trials : null, nav = race ?? (zone ? null : guide?.goal ? guide : null), route = zone ? zone.route : nav?.route, live = driving && route !== undefined && route.n > 1;
    this.root.classList.toggle('on', live);
    if (!live || !guide) return;
    const s = nav ? nav.turn : route.next, turn = nav?.wrongWay ?? false, left = s ? s.at - route.done : route.left, kind = turn ? 'back' : !s || left > 600 ? 'straight' : Math.abs(s.turn) > 2.5 ? 'back' : s.turn > 0 ? 'left' : 'right';
    if (this.text.get('arrow') !== kind) { this.text.set('arrow', kind); $('turn-arrow').setAttribute('d', ARROWS[kind]); }
    this.set('turn-far', turn ? 'Развернитесь' : left < 15 ? 'Сейчас' : far(left));
    this.set('turn-name', turn ? '' : s ? `${sideOf(s)}${s.name ? ` по ${ofStreet(s.name, true)}` : ', во двор'}${s.way ? `, ${s.way}` : ''}` : race || zone ? 'до финиша' : guide!.goal!.title);
  }
}
