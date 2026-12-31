import { CONFIG } from '../config';
import type { Simulation } from '../sim/simulation';

const MEDALS = ['золото', 'серебро', 'бронза'], Q = CONFIG.quests, km = new Set(['road', 'clean', 'night']);
const $ = (id: string): HTMLElement => document.getElementById(id)!;
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
const clock = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0').replace('.', ',')}`;

/** «Дела» в меню: задания дня, заезды на время, открытые места. Рисуется заново при каждом открытии. */
export class TasksUi {
  private readonly sim: Simulation;
  private readonly race: (course: number) => void;
  constructor(sim: Simulation, race: (course: number) => void) {
    this.sim = sim; this.race = race;
    if (!sim.quests) return;
    for (const e of document.querySelectorAll<HTMLElement>('#menu .tasks')) e.hidden = false;
    const menu = $('menu') as HTMLDialogElement;
    new MutationObserver(() => { if (menu.open) this.draw(); }).observe(menu, { attributes: true, attributeFilter: ['open'] });
  }
  private draw(): void {
    const quests = this.sim.quests!, rally = this.sim.rally!, list = $('tasks-day'), races = $('tasks-race');
    list.replaceChildren(...quests.today.map((id, i) => {
      const k = Q.kinds[id], have = quests.count[i]!, li = make('li', '', quests.paid[i] ? 'ok' : ''), bar = make('i');
      const n = km.has(id) ? `${(have / 1000).toFixed(1).replace('.', ',')} из ${k.goal / 1000} км` : `${Math.floor(have).toLocaleString('ru-RU')} из ${k.goal.toLocaleString('ru-RU')}`;
      bar.style.setProperty('--p', String(Math.min(1, have / k.goal)));
      li.append(make('span', k.title), make('b', quests.paid[i] ? 'Готово' : `${k.pay.toLocaleString('ru-RU')} ₸`), make('small', n), bar);
      return li;
    }));
    $('tasks-note').textContent = quests.finished ? `Все задания на сегодня выполнены${quests.streak > 1 ? `, ${quests.streak}-й день подряд` : ''}. Новые будут завтра.` : `За все три ещё ${(Q.all * Math.min(Q.streak, quests.day - quests.last === 1 ? quests.streak + 1 : 1)).toLocaleString('ru-RU')} ₸.`;
    races.replaceChildren(...CONFIG.rally.courses.map((c, i) => {
      const b = make('button'), r = rally.records[i];
      b.type = 'button'; b.append(make('span', c.title), make('small', r ? `${clock(r.time)}${r.medal < 3 ? `, ${MEDALS[r.medal]!}` : ''}` : c.about));
      b.addEventListener('click', () => { ($('menu') as HTMLDialogElement).close(); this.race(i); });
      return b;
    }));
    const left = Q.spots.filter((s) => !quests.spots.has(s.id));
    $('tasks-spots').textContent = `Открыто мест: ${quests.spots.size} из ${Q.spots.length}. ${left.length ? `Ещё не были: ${left.slice(0, 4).map((s) => s.title).join('; ')}${left.length > 4 ? ' и другие' : ''}.` : 'Вы видели весь город.'}`;
  }
}
