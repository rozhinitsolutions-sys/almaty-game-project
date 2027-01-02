import { CONFIG } from '../config';
import type { Simulation } from '../sim/simulation';
import type { Place } from '../sim/guide';
import type { Trial } from '../sim/trials';

const MEDALS = ['золото', 'серебро', 'бронза'], Q = CONFIG.quests, km = new Set(['road', 'clean', 'night']);
const $ = (id: string): HTMLElement => document.getElementById(id)!;
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
const clock = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0').replace('.', ',')}`;

/** «Дела» в меню: задания дня, испытания, заезды на время, открытые места. Рисуется заново при каждом открытии. */
export class TasksUi {
  private readonly sim: Simulation;
  private readonly race: (course: number) => void;
  private readonly attempt: (t: Trial) => void;
  private readonly lead: (p: Place) => void;
  constructor(sim: Simulation, race: (course: number) => void, attempt: (t: Trial) => void, lead: (p: Place) => void) {
    this.sim = sim; this.lead = lead; this.race = race; this.attempt = attempt;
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
    const { trials } = this.sim;
    if (trials) {
      $('tasks-stars').textContent = `Ворота стоят прямо на улицах: проехали под ними, и попытка пошла. Собрано звёзд: ${trials.stars} из ${trials.most}.`;
      $('tasks-trials').replaceChildren(...trials.list.map((t) => {
        const b = make('button'), { title, unit } = CONFIG.trials.kinds[t.kind], n = (v: number): string => v.toLocaleString('ru-RU');
        b.type = 'button'; b.append(make('span', t.title), make('b', `${'★'.repeat(t.stars)}${'☆'.repeat(3 - t.stars)}`), make('small', `${title}${t.best ? `, рекорд ${n(t.best)}` : ''}${t.stars < 3 ? `, ${'★'.repeat(t.stars + 1)} за ${n(t.goals[t.stars]!)}${t.kind === 'radar' ? ` ${unit}` : ''}` : ''}`));
        b.addEventListener('click', () => { ($('menu') as HTMLDialogElement).close(); this.attempt(t); });
        return b;
      }));
    }
    const { apples } = this.sim;
    if (apples) {
      const { list } = CONFIG.apples, n = apples.found.size, me = this.sim.player;
      $('apples-note').textContent = apples.done ? 'Все тридцать найдены. Золотая краска ждёт в автосалоне.' : `Найдено ${n} из ${list.length}. Спрятаны во дворах, у известных мест и на двух крышах, куда садится вертолёт. За все дают золотую краску. Ближайшие:`;
      $('apples-list').replaceChildren(...apples.nearest(me.x, me.z).map(({ i, far }) => {
        const b = make('button'), a = list[i]!;
        b.type = 'button'; b.append(make('span', a.title), make('b', far < 950 ? `${Math.max(1, Math.round(far / 50)) * 50} м` : `${(far / 1000).toFixed(1).replace('.', ',')} км`), make('small', a.where));
        b.addEventListener('click', () => { ($('menu') as HTMLDialogElement).close(); this.lead({ id: 'apple', title: a.where.split(',')[0]!, ...apples.hazy(i) }); });
        return b;
      }));
    }
    const left = Q.spots.filter((s) => !quests.spots.has(s.id));
    $('tasks-spots').textContent = `Открыто мест: ${quests.spots.size} из ${Q.spots.length}. ${left.length ? `Ещё не были: ${left.slice(0, 4).map((s) => s.title).join('; ')}${left.length > 4 ? ' и другие' : ''}.` : 'Вы видели весь город.'}`;
  }
}
