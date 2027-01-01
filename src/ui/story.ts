import { CONFIG } from '../config';
import type { Simulation } from '../sim/simulation';
import type { Missions, MissionState } from '../sim/missions';
import type { Pose } from '../world/types';
import { nameOf } from './online';
import type { Deal, Panels } from './panels';
import { tenge } from '../sim/wallet';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
const far = (m: number): string => (m < 1000 ? `${Math.round(m / 10) * 10} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`);
const clock = (t: number): string => { const s = Math.ceil(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const stars = (n: number): string => '★'.repeat(n) + '☆'.repeat(3 - n);
export type Say = (kind: string, title: string, text: string, price: string, a: string, b?: string, c?: string) => Deal;
/** Что историям нужно от игры. */
export interface Stagehand {
  say(text: string, ms: number): void;
  cheer(what: 'star' | 'level' | 'burn' | 'gate', k?: number): void;
  /** Почему сейчас нельзя. Пусто — можно. */
  tied(): string;
  /** Догрузить место и поставить туда игрока. */
  move(pose: Pose): Promise<boolean>;
  /** Сесть в вертолёт. */
  fly(): void;
}

/** Миссии на экране: реплики, цель, часы, карточки и список в меню. Правил здесь нет: они в sim/missions. */
export class Story {
  private readonly missions: Missions;
  private readonly sim: Simulation; private readonly panels: Panels; private readonly hand: Stagehand;
  private readonly line = $('line'); private readonly who = $('line-who'); private readonly words = $('line-text');
  private speaking = 0;
  private closing = 0;
  private seen = -1;
  /** Строка цели, когда часов на экране нет. */
  goal = '';

  constructor(sim: Simulation, missions: Missions, panels: Panels, hand: Stagehand) {
    this.sim = sim; this.missions = missions; this.panels = panels; this.hand = hand;
    const menu = $('menu') as HTMLDialogElement;
    new MutationObserver(() => { if (menu.open) this.draw(); }).observe(menu, { attributes: true, attributeFilter: ['open'] });
  }

  /** Часы миссии заняты: остальным они не нужны. */
  get timing(): boolean { return this.missions.running && this.big !== ''; }
  private big = '';

  update(dt: number): void {
    const { missions: m, hand } = this;
    if (m.travel) void this.travel();
    if (m.chime) { const c = m.chime; m.chime = ''; if (c === 'won') hand.cheer('star', m.result?.stars ?? 1); else if (c === 'fail') hand.cheer('burn'); else if (c === 'go') hand.cheer('level'); else hand.cheer('gate'); }
    if (m.broken) { hand.say(m.broken, 3500); m.broken = ''; }
    if (this.seen !== m.version) { this.seen = m.version; this.closing = CONFIG.missions.linger; if (!m.lines.length && !m.on && m.phase !== 'won') this.hush(); if (m.phase === 'fail') this.hush(); }
    // Итог сам уходит с экрана: играть он не мешает.
    if (m.phase === 'won' && (this.closing -= dt) <= 0) m.close();
    this.speak(dt);
    this.show();
  }
  private hush(): void { this.speaking = 0; this.line.hidden = true; }
  private speak(dt: number): void {
    if (this.speaking > 0 && (this.speaking -= dt) > 0) return;
    const next = this.missions.moving ? undefined : this.missions.lines.shift();
    if (!next) { if (!this.line.hidden) this.line.hidden = true; return; }
    this.who.textContent = next[0]; this.words.textContent = next[1]; this.line.hidden = false;
    this.speaking = 1.8 + next[1].length * 0.055;
  }

  /** Часы, полоса и строка цели. */
  private show(): void {
    const { missions: m, sim } = this, s = m.running ? m.plan : null, p = sim.player;
    let big = '', gap = '', hot = false, share = 0, text = s?.text ?? '';
    if (s) {
      const mark = m.mark, d = m.guide.goal && sim.inCar ? m.guide.route.left : mark ? Math.hypot(mark.x - p.x, mark.z - p.z) : 0, { rival } = m, timed = m.left < Infinity;
      if (timed) { big = clock(m.left); hot = m.left < 15; share = 1; }
      if (m.count > 0) { big = String(Math.ceil(m.count)); text = 'Приготовьтесь'; } else if (s.do === 'race' && rival.on) { const ahead = Math.round((rival.left - d) / 5) * 5; big = ahead >= 0 ? '1 место' : '2 место'; gap = `${ahead >= 0 ? '+' : '−'}${Math.abs(ahead)} м`; hot = ahead < 0; share = 1 - d / Math.max(1, m.guide.route.total); } else if (s.do === 'catch' && rival.on) { big = far(Math.max(10, rival.distance)); share = m.meter; hot = rival.distance > CONFIG.missions.lost * 0.7; gap = m.meter > 0.02 ? `${Math.round(m.meter * 100)} %` : ''; } else if (s.do === 'keep') { big = `${Math.round(sim.car.speed * 3.6)} км/ч`; hot = sim.car.speed < s.least!; share = hot ? m.meter : 1; } else if (s.do === 'trick') { gap = `${Math.round(m.meter * 100)} %`; share = m.meter; } else if (s.do === 'fly' && sim.mode === 'heli') { big = `${Math.round(sim.height / 5) * 5} м`; gap = far(d); share = m.meter; } else if (timed) gap = far(d);
      if (s.fragile) { const c = `${s.cargo!} ${Math.round(m.cargo * 100)} %`; if (big) text = `${text}. ${c}`; else text = `${text}, ${far(d)}. ${c}`; } else if (!big && mark) text = `${text}, ${far(d)}`;
      if (s.do === 'fly' && sim.mode !== 'heli') text = `Садитесь в вертолёт у Арбата, ${far(sim.heliDistance())}`;
    }
    this.goal = big ? '' : text; this.big = big;
    if (s && big) this.panels.clock(big, gap, hot, text, share);
  }

  /** Карточка. undefined — миссиям сказать нечего. */
  deal(say: Say): Deal | null | undefined {
    const { missions: m, sim } = this;
    if (m.phase === 'run') return null;
    if (m.phase === 'fail') {
      if (!m.lead) return say('mission', 'Сорвалось', m.why, '', '', '', 'Выйти');
      return say('mission', 'Сорвалось', `${m.why}\n${m.fails > 1 ? 'Этот шаг стал немного легче' : 'Начнёте с этого же места'}`, '', 'Ещё раз', m.skippable ? 'Пропустить шаг' : 'С начала', 'Закончить');
    }
    if (m.phase === 'won' && m.result) {
      const r = m.result, { plan } = r.mission, next = m.next;
      return say('mission', stars(r.stars), `${plan.title}\n${r.swift ? '★' : '☆'} Время ${clock(r.time)}${r.swift ? '' : `, нужно ${clock(plan.swift)}`}\n${r.clean ? '★' : '☆'} Ударов ${Math.min(r.hits, 99)}${r.clean ? '' : `, можно ${plan.hits}`}${r.together ? '\nПрошли вместе: надбавка к плате' : ''}`, `+${tenge(r.money)}`, next ? 'Следующая' : '', 'Ещё раз', 'Закрыть');
    }
    const f = m.call;
    if (f) return say('invite-mission', `${nameOf(f)} проходит миссию`, `«${m.list[f.state.mission!.plan]!.plan.title}»\nВместе: шаг засчитают обоим, плата выше`, '', 'Помочь', '', 'Не сейчас');
    const here = sim.inCar || sim.onFoot ? m.near(sim.player.x, sim.player.z) : null;
    if (here) return say('mission', here.plan.title, `${here.plan.about}${here.stars ? `\n${stars(here.stars)}, лучшее время ${clock(here.best)}` : ''}`, here.stars ? '' : tenge(here.plan.pay), 'Начать');
    return undefined;
  }
  /** true: клавиша была для миссии. */
  decide(kind: string, a: 'yes' | 'more' | 'no'): boolean {
    const { missions: m, sim } = this;
    if (m.phase === 'run') return true;
    if (m.phase === 'fail') { if (a === 'no') m.quit(m.lead ? 'Миссия ждёт вас на карте' : 'Вы вышли из миссии'); else if (a === 'yes') m.again(false); else if (m.skippable) m.skip(); else m.again(true); return true; }
    if (m.phase === 'won') { const last = m.active!, next = m.next; m.close(); if (a === 'yes' && next) this.begin(next); else if (a === 'more') this.begin(last); return true; }
    if (kind === 'invite-mission') { const f = m.call; if (!f) return true; if (a === 'no') m.refuse(f); else if (a === 'yes') { const why = this.hand.tied(); if (why) this.hand.say(why, 3500); else if (!m.join(f)) this.hand.say('Присоединиться не получилось', 3000); } return true; }
    if (kind !== 'mission') return false;
    if (a === 'yes') { const here = m.near(sim.player.x, sim.player.z); if (here) this.begin(here); }
    return true;
  }
  begin(q: MissionState): void {
    const why = this.missions.on ? '' : this.hand.tied();
    if (why) { this.hand.say(why, 3500); return; }
    this.sim.guide?.stop(); this.missions.begin(q.i, this.sim.player, this.sim.inCar);
  }

  /** Перенос на место. Пока он идёт, миссия ждёт. */
  private async travel(): Promise<void> {
    const { missions: m, sim, hand } = this, t = m.travel!, version = m.version;
    m.travel = null;
    hand.say('Едем на место', 1800);
    const ok = await hand.move(t.pose);
    if (m.version !== version) return;
    if (!ok) { m.quit('Не получилось встать на место'); return; }
    sim.traffic?.clear(t.pose.x, t.pose.z, 24); sim.parkedCars?.clear(t.pose.x, t.pose.z, 7); sim.people?.clear(t.pose.x, t.pose.z, 4); sim.stunts?.reset();
    if (t.heli) { sim.stepOut(); hand.fly(); }
    m.arrive();
  }

  /** Список в меню. */
  private draw(): void {
    const { missions: m } = this, menu = $('menu') as HTMLDialogElement, quit = $('mission-quit');
    $('mission-note').textContent = m.on ? `Сейчас идёт: «${m.active!.plan.title}». ${m.plan!.text}.` : m.next ? `Пройдено ${m.passed} из ${m.list.length}, звёзд ${m.stars} из ${m.list.length * 3}. Начать можно отсюда или из жёлтого круга в городе.` : `Весь сюжет пройден, звёзд ${m.stars} из ${m.list.length * 3}.`;
    quit.hidden = !m.on; quit.onclick = () => { menu.close(); m.quit('Миссия закончена'); };
    $('mission-list').replaceChildren(...m.list.map((q) => {
      const b = make('button'), open = m.open(q.i), { plan } = q;
      b.type = 'button'; b.disabled = !open;
      b.append(make('span', `${q.i + 1}. ${plan.title}`), make('b', open ? stars(q.stars) : ''), make('small', !open ? 'Откроется после предыдущих' : q.stars ? `${plan.about}. Лучшее время ${clock(q.best)}` : `${plan.about}. ${tenge(plan.pay)}`));
      b.addEventListener('click', () => { menu.close(); if (m.on) m.quit(''); this.begin(q); });
      return b;
    }));
  }
}
