import { CONFIG } from '../config';
import { Board, TRACKS } from '../sim/board';
import type { Simulation } from '../sim/simulation';
import type { Settings } from './settings';

const KEY = 'almaty.board.v1', $ = (id: string): HTMLElement => document.getElementById(id)!;
const lap = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0').replace('.', ',')}`;
const gapText = (s: number): string => `${s.toFixed(1).replace('.', ',')} с`;
export const trackName = (i: number): string => CONFIG.rally.courses[i]?.title ?? 'Серпантин Медеу';
const seconds = (): number => Math.floor(Date.now() / 1000);

/** Таблица рекордов на этом компьютере: собирает наши времена, хранит чужие, рисует раздел в меню. */
export class Records {
  readonly board: Board;
  private readonly sim: Simulation;
  private readonly settings: Settings;
  private readonly keep: boolean;
  private saved = 0;
  private track = 0;
  private readonly time = (i: number): number => (i < TRACKS - 1 ? this.sim.rally!.records[i]?.time : this.sim.race?.best?.time) ?? 0;
  /** Строка итога заезда: считается один раз на заезд. */
  private line = ''; private lineOf = -1;
  /** За кем гонимся в этом заезде. */
  private goal = ''; private goalOf = -1;

  /** keep: можно ли помнить между запусками (в проверочных сценариях нельзя). */
  constructor(sim: Simulation, settings: Settings, keep: boolean) {
    this.sim = sim; this.settings = settings; this.keep = keep;
    let raw: string | null = null;
    if (keep) try { raw = localStorage.getItem(KEY); } catch { /* хранилище недоступно */ }
    const id = Array.from(crypto.getRandomValues(new Uint8Array(10)), (v) => (v % 36).toString(36)).join('');
    this.board = Board.recall(raw, id, seconds());
    if (!sim.rally) return;
    const menu = $('menu') as HTMLDialogElement;
    for (let i = 0; i < TRACKS; i++) { const b = document.createElement('button'); b.type = 'button'; b.textContent = trackName(i); b.addEventListener('click', () => { this.track = i; this.draw(); }); $('board-tracks').append(b); }
    new MutationObserver(() => { if (!menu.open) return; this.track = this.recent(); this.draw(); }).observe(menu, { attributes: true, attributeFilter: ['open'] });
  }
  /** Раз в секунду: забрать свои новые времена и сохранить. */
  tick(): void {
    if (!this.sim.rally) return;
    const { board } = this;
    board.mine(this.settings.name, this.time, seconds());
    if (board.version === this.saved) return;
    this.saved = board.version;
    if (this.keep) try { localStorage.setItem(KEY, JSON.stringify(board.save())); } catch { /* места нет: таблица живёт до закрытия вкладки */ }
    if (($('menu') as HTMLDialogElement).open) this.draw();
  }
  /** Показать трассу, где ездили последней, а без неё — ту, где есть чьё-то время. */
  private recent(): number {
    const { rally, race } = this.sim;
    if (rally?.phase === 'done') return rally.course;
    if (race?.phase === 'done') return TRACKS - 1;
    for (let i = 0; i < TRACKS; i++) if (this.board.rows(this.track).length === 0 && this.board.rows(i).length) return i;
    return this.track;
  }
  /** «Санжар 3:12,40» — ближайшее время друга, которое ещё не побито. */
  target(track: number, version: number): string {
    if (this.goalOf !== version) { this.goalOf = version; const t = this.board.ahead(track, this.time(track) || Infinity); this.goal = t ? `${t.name || 'Друг'} ${lap(t.laps[track]!)}` : ''; }
    return this.goal;
  }
  /** Место среди друзей после заезда. Пусто, если на трассе ещё никого не было. */
  verdict(track: number, version: number): string {
    if (this.lineOf === version) return this.line;
    this.lineOf = version; this.tick();
    const rows = this.board.rows(track), at = rows.findIndex((r) => r.me);
    this.line = at < 0 || rows.length < 2 ? '' : at === 0 ? `\nВы первый среди друзей, ${rows[1]!.name} позади на ${gapText(rows[1]!.time - rows[0]!.time)}` : `\nСреди друзей ${at + 1} из ${rows.length}, до ${rows[at - 1]!.name} ${gapText(rows[at]!.time - rows[at - 1]!.time)}`;
    return this.line;
  }
  private draw(): void {
    const { board, track } = this, rows = board.rows(track), list = $('board-list'), best = rows[0]?.time ?? 0, crowns = board.crowns(), top = crowns[0];
    [...$('board-tracks').children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === track)));
    list.replaceChildren(...rows.slice(0, CONFIG.board.show).map((r) => {
      const li = document.createElement('li'), n = document.createElement('span'), t = document.createElement('b'), g = document.createElement('small');
      if (r.me) li.className = 'me';
      n.textContent = r.me && r.name !== 'Вы' ? `${r.name} (вы)` : r.name; t.textContent = lap(r.time); g.textContent = r.time > best ? `+${gapText(r.time - best)}` : 'лучшее';
      li.append(n, g, t); return li;
    }));
    list.hidden = !rows.length;
    $('board-note').textContent = !rows.length ? 'Эту трассу ещё никто не проехал. Станьте первым.' : board.others.size ? (board.me.name ? '' : 'Впишите имя ниже, иначе друзья увидят вас без имени.') : 'Время друга появится, когда вы окажетесь в городе одновременно, и останется в таблице.';
    $('board-top').textContent = !top || !board.others.size ? '' : crowns[1]?.count === top.count ? `Первых мест поровну: ${crowns.filter((c) => c.count === top.count).map((c) => (c.me ? 'вы' : c.name)).join(', ')}, по ${top.count}.` : `Лидер города: ${top.me ? 'вы' : top.name}, первых мест: ${top.count} из ${TRACKS}.`;
  }
}
