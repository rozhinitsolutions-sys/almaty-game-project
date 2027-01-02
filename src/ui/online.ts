import { Chat } from '../sim/chat';
import { ChatBox } from './chatBox';
import { CONFIG, type CarId } from '../config';
import type { View } from '../render/view';
import { tagUp } from '../render/friendsView';
import { BACK, BRAKE, CAR, DARK, FALL, FOOT, type Friend, type FriendState, HAND, HELI, HIGH, HORN, packState, packDents, PLANE } from '../sim/friends';
import type { Simulation } from '../sim/simulation';
import type { Settings } from './settings';
import { type Records, trackName } from './records';
import { openWire, type Wire } from './wire';

const O = CONFIG.online, $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
export const nameOf = (f: Friend): string => f.state.name || `Игрок ${f.slot + 1}`;
export const farText = (m: number): string => (m < 1000 ? `${Math.round(m / 10) * 10} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`);
const lap = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0').replace('.', ',')}`;

/** Игра с друзьями: рассказывает о себе, слушает остальных, показывает имена, список и фразы. */
export class Online {
  private wire: Wire | null = null;
  private readonly sim: Simulation;
  private readonly view: View;
  private readonly settings: Settings;
  private readonly say: (text: string, ms: number) => void;
  private readonly visit: (f: Friend) => void;
  /** Когда вошли: чьё время раньше, у того общие часы и погода. */
  private readonly joined = Date.now();
  private readonly mine: FriendState;
  private sentAt = 0;
  private sent = '';
  private listAt = 0;
  /** Таблица рекордов: слушаем раз в секунду, рассказываем, когда она изменилась. */
  records: Records | null = null;
  private boardAt = 0;
  private told = -1;
  private readonly learn = (raw: unknown): void => { this.records!.board.hear(raw, Date.now() / 1000); };
  private readonly tags: { root: HTMLElement; name: HTMLElement; text: HTMLElement; shown: string; said: number; until: number }[] = [];
  private readonly at = { x: 0, y: 0 };
  private readonly heard = new Set<string>();
  private readonly note = (id: string, state: unknown): void => { this.heard.add(id); this.sim.friends.hear(id, state, this.now); };
  private now = 0;
  private readonly talk = $('talk');
  private readonly chat = new Chat();
  private readonly box: ChatBox;
  private readonly party = $('party');

  constructor(sim: Simulation, view: View, settings: Settings, say: (text: string, ms: number) => void, visit: (f: Friend) => void, race: (course: number) => void, board: (f: Friend) => void) {
    this.board = board;
    this.sim = sim; this.view = view; this.settings = settings; this.say = say; this.visit = visit;
    this.mine = { t: 0, j: this.joined, name: '', woman: false, mode: CAR, car: 'cab', paint: 0, flags: 0, pose: new Float32Array(12), body: new Float32Array(8), said: 0, phrase: 0, best: 0, host: 0, seat: 0, hours: 0, rain: 0, race: null };
    if (sim.rally) sim.rally.me = this.joined;
    sim.friends.me = this.joined; if (sim.missions) sim.missions.me = this.joined; if (sim.calls) sim.calls.me = this.joined;
    for (const f of sim.friends.list) {
      const root = document.createElement('div'), name = document.createElement('b'), text = document.createElement('span');
      root.style.setProperty('--c', O.colours[f.slot]!); root.append(text, name); root.hidden = true; $('tags').append(root);
      this.tags.push({ root, name, text, shown: '', said: 0, until: 0 });
    }
    O.phrases.forEach((p, i) => { const b = document.createElement('button'), k = document.createElement('kbd'); b.type = 'button'; k.textContent = String(i + 1); b.append(k, p); b.addEventListener('click', () => this.speak(i)); this.talk.append(b); });
    const cup = document.createElement('button'), key = document.createElement('kbd');
    cup.type = 'button'; cup.className = 'cup'; key.textContent = String(O.phrases.length + 1); cup.append(key, 'Устроить гонку'); cup.addEventListener('click', () => this.races()); this.talk.append(cup);
    CONFIG.rally.courses.forEach((c, i) => { const b = document.createElement('button'), k = document.createElement('kbd'), t = document.createElement('span'), s = document.createElement('small'); b.type = 'button'; b.className = 'course'; k.textContent = String(i + 1); s.textContent = c.about; t.append(c.title, s); b.append(k, t); b.addEventListener('click', () => this.pick(i)); this.talk.append(b); });
    this.race = race;
    this.mine.notes = this.chat.mine;
    this.box = new ChatBox(this.chat, this.talk, (text) => { const why = this.chat.say(text, performance.now() / 1000); if (!why) this.sentAt = 0; return why; }, say, () => { this.talk.hidden = true; });
    $('online-race').addEventListener('click', () => { ($('menu') as HTMLDialogElement).close(); this.races(); });
    // Пока список фраз открыт, цифры выбирают фразу, а не ответ на карточке.
    addEventListener('keydown', (e) => {
      if (e.code === 'Enter' && !e.repeat && this.talk.hidden && document.activeElement === document.body && !document.querySelector('dialog[open]') && this.sim.friends.count) { e.preventDefault(); this.open(); this.box.focus(); return; }
      if (this.talk.hidden || e.repeat || (e.target instanceof HTMLInputElement && e.code !== 'Escape')) return;
      const i = /^Digit[0-9]$/.test(e.code) ? (Number(e.code[5]) + 9) % 10 : -1;
      if (e.code === 'Escape') { this.talk.hidden = true; e.stopImmediatePropagation(); e.preventDefault(); } else if (i >= 0) { e.stopImmediatePropagation(); if (this.talk.dataset.kind === 'race') { if (i < CONFIG.rally.courses.length) this.pick(i); } else if (i < O.phrases.length) this.speak(i); else if (i === O.phrases.length) this.races(); }
    }, true);
    this.party.addEventListener('click', () => this.open());
    void openWire().then((w) => { this.wire = w; if (!w) return; $('online').hidden = $('start-online').hidden = $('start-name-row').hidden = false; document.body.classList.add('online'); });
  }

  get on(): boolean { return this.wire !== null; }

  /** Открыть или закрыть список фраз. */
  open(): void {
    if (!this.on) return;
    if (!this.sim.friends.count) { this.say('В городе пока никого из друзей', 2500); return; }
    this.talk.dataset.kind = 'say';
    this.talk.hidden = !this.talk.hidden;
  }
  /** Список трасс. */
  races(): void {
    if (!this.sim.friends.count) { this.say('Для гонки нужен хотя бы один друг в городе', 3000); return; }
    this.talk.dataset.kind = 'race'; this.talk.hidden = false;
  }
  private pick(i: number): void { this.talk.hidden = true; this.race(i); }
  private readonly board: (f: Friend) => void;
  /** Кто из друзей сидит в нашей машине. */
  private readonly inside = new Set<number>();
  private readonly race: (course: number) => void;
  /** Пассажир просит остановиться. */
  halt(): void { this.speak(O.halt); }
  private speak(i: number): void { this.mine.said++; this.mine.phrase = i; this.talk.hidden = true; this.sentAt = 0; this.say(`Вы: ${O.phrases[i]!}`, 2200); }

  /** Каждый кадр. playing: игрок уже в городе, а не в меню старта. */
  frame(now: number, playing: boolean): void {
    const { wire, sim } = this, { friends } = sim;
    if (!wire) return;
    this.now = now;
    this.heard.clear();
    wire.each(this.note);
    for (const f of friends.list) if (f.on && !this.heard.has(f.id)) friends.leave(f);
    friends.sync(now);
    if (playing && now - this.sentAt >= 1000 / O.rate - 2) this.tell(now);
    for (const n of friends.news) { if (!n.came) this.tags[n.friend.slot]!.root.hidden = true; else this.tags[n.friend.slot]!.said = n.friend.state.said; if (playing) this.say(n.came ? `${n.name || 'Друг'} теперь в городе` : `${n.name || 'Друг'} уехал из города`, 4000); this.listAt = 0; }
    friends.news.length = 0;
    for (const f of friends.list) {
      const now = f.on && f.riding && f.state.host === this.joined;
      if (now === this.inside.has(f.slot)) continue;
      if (now) { this.inside.add(f.slot); this.say(`${nameOf(f)} едет с вами`, 3500); } else { this.inside.delete(f.slot); if (f.on) this.say(`${nameOf(f)}: дальше пешком`, 3000); }
    }
    // Время суток и дождь общие с тем, кто вошёл раньше.
    const lead = friends.leader(this.joined), { clock, weather } = sim;
    weather.shared = lead ? lead.rain : null;
    if (lead && clock.mode === 'flow') { const gap = Math.abs(clock.hours - lead.hours); if (Math.min(gap, 24 - gap) > 0.08) clock.hours = lead.hours; }
    for (const f of friends.list) if (f.on && f.state.notes) { const m = this.chat.hear(f.state.j, nameOf(f), f.state.notes, now / 1000); if (m) this.spoken(f, m.text, now); }
    this.box.frame(now / 1000, !this.talk.hidden, this.talk);
    if (playing) this.label(now);
    if (playing && this.records && now - this.boardAt > 1000) { this.boardAt = now; this.swap(this.records); }
    if (now - this.listAt > 500) { this.listAt = now; this.list(playing); }
  }

  private swap(records: Records): void {
    const { board } = records, wire = this.wire!;
    wire.boards(this.learn); records.tick();
    if (board.version !== this.told) { this.told = board.version; wire.tell(board.tell()); }
    const n = board.news.shift();
    if (n) this.say(`${n.name} быстрее вас: ${trackName(n.track)}, ${lap(n.time)}`, 5000);
  }
  private tell(now: number): void {
    const { sim, mine: s, view, settings } = this, { car, walker, theft, career, craft, chute } = sim, { pose, body } = s;
    s.name = settings.name; s.woman = settings.hero === 'woman'; s.wear = settings.wear[settings.hero];
    s.car = theft?.hot ? theft.hot.kind : ((career?.current ?? 'cab') as CarId); s.paint = view.paint; s.hurt = packDents(car.dents);
    pose[0] = car.pos.x; pose[1] = car.pos.y; pose[2] = car.pos.z; pose[3] = car.rot.x; pose[4] = car.rot.y; pose[5] = car.rot.z; pose[6] = car.rot.w; pose[7] = car.vel.x; pose[8] = car.vel.y; pose[9] = car.vel.z; pose[10] = car.steerAngle; pose[11] = 0;
    s.flags = (sim.inCar && car.brake > 0.05 ? BRAKE : 0) | (car.handbrake ? HAND : 0) | (car.reversing ? BACK : 0) | (sim.beam === 1 ? HIGH : sim.beam === 2 ? DARK : 0) | (sim.horn ? HORN : 0);
    s.mode = sim.mode === 'car' ? CAR : sim.mode === 'plane' ? PLANE : sim.mode === 'heli' ? HELI : sim.mode === 'fall' ? FALL : FOOT;
    if (craft) { const { pos: p, rot: r } = craft; body[0] = p.x; body[1] = p.y; body[2] = p.z; body[3] = r.x; body[4] = r.y; body[5] = r.z; body[6] = r.w; body[7] = craft.rpm; }
    else if (s.mode === FALL) { const c = chute!; body[0] = c.pos.x; body[1] = c.pos.y; body[2] = c.pos.z; body[3] = c.yaw; body[4] = c.open; body[5] = c.dive; body[6] = c.bank; body[7] = c.swing; }
    else if (sim.mode === 'cabin') { const { pose: p } = sim.seat; body.fill(0); body[0] = p.x; body[1] = p.y; body[2] = p.z; body[3] = p.yaw; }
    else if (sim.mode === 'ride') { const c = sim.host!.car; body.fill(0); body[0] = c.pos.x; body[1] = c.pos.y; body[2] = c.pos.z; body[3] = c.yaw; }
    else { const w = walker; body[0] = w.pos.x; body[1] = w.pos.y; body[2] = w.pos.z; body[3] = w.yaw; body[4] = w.gait; body[5] = w.speed; body[6] = w.fall; body[7] = w.grounded || w.down > 0 ? 0 : 1; }
    s.ride = sim.onFoot ? walker.mount : 0;
    s.host = sim.mode === 'ride' ? sim.host!.state.j : 0; s.seat = Math.max(0, sim.pew);
    s.race = sim.rally?.shared ?? null; s.mission = sim.missions?.shared ?? null; s.call = sim.calls?.shared ?? null;
    s.best = sim.race?.best?.time ?? 0; s.hours = 0; s.rain = 0; s.t = 0;
    // Стоим на месте — напоминаем о себе раз в секунду, а не пятнадцать.
    const same = JSON.stringify(packState(s));
    if (same === this.sent && now - this.sentAt < O.calm * 1000) return;
    this.sent = same; this.sentAt = now;
    s.t = now; s.hours = sim.clock.hours; s.rain = sim.weather.rain;
    this.wire!.send(packState(s));
  }

  /** Сообщение друга: ещё и над его машиной. */
  private spoken(f: Friend, text: string, now: number): void { const t = this.tags[f.slot]!; t.text.textContent = text; t.until = now + O.talk * 1000; }

  /** Имена и фразы над друзьями. */
  private label(now: number): void {
    const { sim, view, at } = this, eye = view.chase.camera.position;
    for (const f of sim.friends.list) {
      const t = this.tags[f.slot]!;
      if (!f.on) continue;
      const { x, y, z } = f.at, d = Math.hypot(x - eye.x, y - eye.y, z - eye.z), name = nameOf(f);
      if (f.state.said !== t.said) { t.said = f.state.said; if (this.chat.silent(f.state.j)) continue; t.until = now + O.talk * 1000; t.text.textContent = O.phrases[f.state.phrase]!; if (d > 60 || !view.onScreen(x, y, z, at)) this.say(`${name}: ${O.phrases[f.state.phrase]!}`, 4500); }
      const { spec } = f.car, seen = d < O.label && view.onScreen(x, y + tagUp(f.riding ? CAR : f.mode, spec.roof - spec.rideHeight) + 0.35 + (f.riding ? 0.3 + 0.35 * f.state.seat : 0), z, at);
      t.root.hidden = !seen;
      if (!seen) continue;
      t.text.hidden = now > t.until;
      const line = f.riding ? name : f.away ? `${name}, отошёл` : d > 40 ? `${name}, ${farText(d)}` : name;
      if (line !== t.shown) { t.shown = line; t.name.textContent = line; }
      t.root.style.transform = `translate(-50%, -100%) translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    }
  }

  /** Можно ли сесть к нему прямо из меню. */
  private seats(f: Friend): boolean { return !f.away && f.mode === CAR && this.sim.host !== f && this.sim.friends.room(f) >= 0; }
  /** Строка сверху, список в меню и на экране старта. */
  private list(playing: boolean): void {
    const { sim, party } = this, { player } = sim, there = sim.friends.list.filter((f) => f.on), far = (f: Friend): number => Math.hypot(f.at.x - player.x, f.at.z - player.z);
    party.hidden = !playing || !there.length;
    if (!there.length) this.talk.hidden = true;
    if (playing) party.replaceChildren(...there.map((f) => { const s = document.createElement('span'); s.style.setProperty('--c', O.colours[f.slot]!); s.textContent = `${nameOf(f)} ${f.away ? 'отошёл' : farText(far(f))}`; return s; }));
    else $('start-online').textContent = there.length ? `Сейчас в городе: ${there.map(nameOf).join(', ')}` : this.wire!.live ? 'Друзья появятся здесь, когда откроют эту же ссылку' : 'Подключаемся к друзьям…';
    if (!($('menu') as HTMLDialogElement).open) return;
    $('online-race').hidden = !there.length;
    $('online-note').textContent = there.length ? '' : this.wire!.live ? 'Пока вы здесь одни. Друг появится сам, когда откроет эту же ссылку. Пригласить: кнопка Share над игрой, роль Commenter.' : 'Подключаемся…';
    const ul = $('online-list');
    // Список обновляется, пока меню открыто, но кнопку под курсором не подменяем.
    const key = there.map((f) => `${f.id}${nameOf(f)}${f.away}${f.state.best}${farText(far(f))}${this.seats(f)}${this.chat.silent(f.state.j)}`).join();
    if (ul.dataset.key === key) return;
    ul.dataset.key = key;
    while (ul.children.length > there.length) ul.lastElementChild!.remove();
    there.forEach((f, i) => {
      let li = ul.children[i] as HTMLLIElement | undefined;
      if (!li) { li = document.createElement('li'); const b = document.createElement('button'); b.type = 'button'; b.textContent = 'К нему'; li.append(document.createElement('span'), b); ul.append(li); const c = document.createElement('button'); c.type = 'button'; c.textContent = 'Сесть к другу'; const m = document.createElement('button'); m.type = 'button'; li.append(c, m); }
      li.style.setProperty('--c', O.colours[f.slot]!);
      li.firstElementChild!.textContent = `${nameOf(f)}, ${f.away ? 'отошёл' : farText(far(f))}${f.state.best ? `. Круг на Медеу ${lap(f.state.best)}` : ''}`;
      const go = li.children[1] as HTMLButtonElement, sit = li.children[2] as HTMLButtonElement;
      go.textContent = 'Перейти к другу'; go.onclick = () => this.visit(f);
      const hush = li.children[3] as HTMLButtonElement, quiet = this.chat.silent(f.state.j);
      hush.textContent = quiet ? 'Слушать снова' : 'Заглушить'; hush.onclick = () => { this.chat.mute(f.state.j, !quiet); this.tags[f.slot]!.until = 0; this.listAt = 0; };
      sit.hidden = !this.seats(f); sit.onclick = () => this.board(f);
    });
  }
}
