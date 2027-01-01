import { CONFIG } from '../config';
import type { Calls } from '../sim/calls';
import type { Simulation } from '../sim/simulation';
import { tenge } from '../sim/wallet';
import type { Deal } from './panels';
import type { Say, Stagehand } from './story';

const C = CONFIG.calls, $ = (id: string): HTMLElement => document.getElementById(id)!;
const clock = (t: number): string => { const s = Math.ceil(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const far = (m: number): string => (m < 1000 ? `${Math.round(m / 10) * 10} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`);
const stars = (n: number): string => '★'.repeat(n) + '☆'.repeat(3 - n);

/** Вызовы города на экране: карточка, строка цели и «Сейчас в городе» в меню. Правила — в sim/calls. */
export class CityCalls {
  goal = '';
  private readonly calls: Calls; private readonly sim: Simulation; private readonly hand: Stagehand;
  private played = 0; private waiting = 0; private seen = -1;
  constructor(sim: Simulation, calls: Calls, hand: Stagehand) {
    this.sim = sim; this.calls = calls; this.hand = hand;
    const menu = $('menu') as HTMLDialogElement;
    new MutationObserver(() => { if (menu.open) this.draw(); }).observe(menu, { attributes: true, attributeFilter: ['open'] });
    $('call-go').addEventListener('click', () => { menu.close(); if (calls.on) { calls.leave(); return; } const why = hand.tied(); if (why) hand.say(why, 3500); else void this.go(); });
  }

  /** wall: часы на стене, с. Новичку сначала дают просто поездить. */
  update(dt: number, wall: number): void {
    const { calls: q, hand } = this;
    this.played += dt;
    if (this.played > C.quiet) q.now = wall;
    if (q.chime) { const c = q.chime; q.chime = ''; if (c === 'won') hand.cheer('star', q.result?.level ?? 1); else if (c === 'call' || c === 'done') hand.cheer('level'); else hand.cheer('gate'); }
    if (q.news) { hand.say(q.news, 3200); q.news = ''; }
    if (this.seen !== q.version) { this.seen = q.version; this.waiting = q.phase === 'offer' ? C.ring : C.linger; }
    // Карточка не висит: позвали один раз, дальше вызов ждёт в меню.
    if ((q.phase === 'offer' || q.phase === 'over') && (this.waiting -= dt) <= 0) { if (q.phase === 'offer') { q.refuse(); hand.say('Вызов ждёт в меню: «Миссии»', 3000); } else q.close(); }
    this.goal = q.on ? this.task() : '';
  }
  private task(): string {
    const { calls: q, sim } = this, { plan, mark } = q, p = sim.player, tail = `${q.count} из ${q.items.length}, осталось ${clock(q.left)}`;
    if (q.hold > 0) return `Не трогайтесь… ${tail}`;
    if (mark) return `${q.homing ? plan.to : mark === q.base ? 'Район поиска' : plan.what}, ${far(q.guide.goal && sim.inCar ? q.guide.route.left : Math.hypot(mark.x - p.x, mark.z - p.z))}. ${tail}`;
    const near = q.signal(p.x, p.z);
    if (near === Infinity) return `Помогите друзьям довезти остальных. ${tail}`;
    // «Теплее — холоднее»: расстояние без направления, ступенями по 50 м.
    return `${plan.seek}: ${near > C.signal ? 'телефон слабый, ищите дальше' : `телефон в ${Math.max(50, Math.ceil(near / 50) * 50)} м`}. ${tail}`;
  }

  deal(say: Say): Deal | null | undefined {
    const { calls: q } = this;
    if (q.phase === 'offer') return say('call', q.plan.title, document.body.classList.contains('touch') ? `${q.area.title}, осталось ${clock(q.left)}` : `${q.plan.about}\n${q.area.title}. ${q.team() ? 'Друзья уже едут' : 'Можно одному, вместе быстрее'}. Осталось ${clock(q.left)}`, `до ${tenge(C.pay[2]!)}`, 'Помочь', '', 'Не сейчас');
    if (q.phase === 'over' && q.result) {
      const r = q.result;
      return say('call', r.level ? stars(r.level) : 'Не успели', `${C.kinds[r.kind].title}: ${r.done} из ${r.all}${r.mine && r.team ? '\nВместе с друзьями' : ''}\nСледующий вызов через ${clock(q.next)}`, r.money ? `+${tenge(r.money)}` : '', '', '', 'Закрыть');
    }
    return undefined;
  }
  decide(a: 'yes' | 'more' | 'no'): void {
    const { calls: q } = this;
    if (q.phase === 'over') { if (a === 'no') q.close(); return; }
    if (a === 'no') q.refuse();
    else if (a === 'yes') { const why = this.hand.tied(); if (why) this.hand.say(why, 3500); else void this.go(); }
  }

  /** Вызов далеко: начинаем сразу у штаба, там же появятся и друзья. Кто в небе, долетит сам. */
  private async go(): Promise<void> {
    const { calls: q, sim, hand } = this, p = sim.player, far = Math.hypot(q.base.x - p.x, q.base.z - p.z) > C.walk, { slot } = q;
    sim.guide?.stop();
    if (far && (sim.inCar || sim.onFoot)) { hand.say('Едем на место', 1800); if (!(await hand.move(q.base)) || q.slot !== slot) return; sim.traffic?.clear(q.base.x, q.base.z, 24); sim.stunts?.reset(); }
    if (q.phase === 'offer') q.join(); else q.again();
  }
  private draw(): void {
    const { calls: q } = this, go = $('call-go') as HTMLButtonElement, live = q.on || q.open || q.phase === 'offer';
    $('call-note').textContent = live ? `${q.plan.title}. ${q.plan.about} ${q.area.title}, осталось ${clock(q.left)}.` : q.now ? `В городе спокойно. Следующий вызов через ${clock(q.next)}, он один для всех, кто в игре.` : 'Вызовы начнутся через минуту: город зовёт всех, кто в игре, раз в десять минут.';
    go.hidden = !live; go.textContent = q.on ? 'Выйти из вызова' : 'Помочь';
  }
}
