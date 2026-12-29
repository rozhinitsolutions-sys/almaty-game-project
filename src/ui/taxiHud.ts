import { fameOf, raises, tenge, trait, type Client } from '../sim/clients';
import { sideOf, type Job, type Phase, type Taxi } from '../sim/taxi';
import type { Guide } from '../sim/guide';
import type { Rally } from '../sim/rally';
import type { City } from '../world/city';
import { ofStreet } from '../world/places';

const $ = <T extends Element = HTMLElement>(id: string): T => document.getElementById(id) as unknown as T;
const far = (m: number): string => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`);
const stars = (v: number): string => v.toFixed(1).replace('.', ',');
const ARROWS = {
  left: 'M31 42V24H16M23 14 12 24l11 10', right: 'M17 42V24h15M25 14l11 10-11 10', back: 'M33 42V20a9 9 0 0 0-18 0v14M7 27l8 9 8-9', straight: 'M24 42V9M14 19 24 8l10 11',
};
const TITLE: Record<Phase, string> = { free: '', offer: 'Заказ', pickup: 'Едем за пассажиром', boarding: 'Пассажир садится', ride: 'Поездка', done: 'Поездка окончена' };

const HAUL: Record<Phase, string> = { free: '', offer: 'Доставка', pickup: 'Едем за посылкой', boarding: 'Грузим посылку', ride: 'Везём посылку', done: 'Посылка доставлена' };

const INK = '#fbf7ee', SUN = '#ffc65c', SEA = '#5fd0c5';
/** Цвет кружка с буквой: у каждого пассажира свой. */
const faceOf = (c: Client): string => `hsl(${(c.seed * 47) % 360} 42% 42%)`;
const rides = (n: number): string => { const a = n % 10, b = n % 100; return `${n} ${a === 1 && b !== 11 ? 'поездка' : a > 1 && a < 5 && (b < 12 || b > 14) ? 'поездки' : 'поездок'}`; };

/** Телефон таксиста (приложение «Баға»): лента заказов с ценой пассажира, своя цена, доход и профиль. Ещё деньги, подсказка поворота и реплики. DOM меняется, только когда меняется текст. */
export class TaxiHud {
  private readonly taxi: Taxi;
  private readonly root = $('taxi');
  private readonly job = $('job');
  private readonly bar = this.job.querySelector<HTMLElement>('#job-bar i')!;
  private readonly mood = $('mood').querySelector<HTMLElement>('i')!;
  private readonly speech = $('speech');
  private readonly turn = $('turn');
  private readonly gain = $('gain');
  private readonly text = new Map<string, string>();
  private version = -1;
  private spoken = -1;
  private shown = 0;
  private gainTimer = 0;
  private known: number;

  private readonly way: Guide | null;
  private readonly city: City;
  private readonly phone = $('phone');
  private readonly chips = [...$('job-raise').children] as HTMLButtonElement[];
  private readonly bids: number[] = [];
  private bidAt = 0;
  private drawn: Job | null = null;
  /** Сколько попросит клавиша 2. */
  get bid(): number { return this.bids[this.bidAt] ?? 0; }

  /** Гонка с друзьями: её трасса важнее навигатора. */
  rally: Rally | null = null;
  constructor(taxi: Taxi, way: Guide | null, act: { accept: () => void; ask: () => void; refuse: () => void; online: (on: boolean) => void }, city: City) {
    this.taxi = taxi; this.way = way; this.city = city;
    const press = (el: HTMLElement, f: () => void) => el.addEventListener('click', () => { f(); el.blur(); });
    this.chips.forEach((b, i) => press(b, () => { this.bidAt = i; this.version = -1; act.ask(); }));
    press($('ph-online'), () => act.online(!taxi.open));
    for (const b of this.phone.querySelectorAll<HTMLElement>('nav button')) press(b, () => this.tab(b.dataset.tab!));
    this.tab('orders');
    this.known = this.shown = taxi.purse.money;
    this.root.hidden = false;
    for (const [id, f] of [['job-yes', act.accept], ['job-more', act.ask], ['job-no', act.refuse]] as const) $(id).addEventListener('click', (e) => { f(); (e.currentTarget as HTMLElement).blur(); });
  }

  private set(id: string, value: string): void { if (this.text.get(id) !== value) { this.text.set(id, value); $(id).textContent = value; } }
  private key(id: string, label: string): void { const b = $(id); b.hidden = label === ''; if (label && this.text.get(id) !== label) { this.text.set(id, label); b.lastElementChild!.textContent = label; } }

  private price(main: string, more: string): void { const p = $('job-price'); p.firstElementChild!.textContent = main; p.lastElementChild!.textContent = more; }

  private tab(name: string): void {
    this.phone.dataset.tab = name;
    for (const b of this.phone.querySelectorAll<HTMLElement>('nav button')) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
    this.version = -1;
  }
  /** Развернуть телефон или убрать. Возвращает, развёрнут ли он теперь. */
  open(): boolean { const on = this.phone.classList.toggle('open'); if (!on) this.tab('orders'); this.version = -1; return on; }
  /** Следующая своя цена. */
  raise(): void { if (this.taxi.phase !== 'offer' || this.taxi.thinking > 0) return; this.bidAt = (this.bidAt + 1) % Math.max(1, this.bids.length); this.version = -1; }

  /** Доход, профиль и состояние линии. */
  private pages(): void {
    const { taxi } = this, { day, history, purse } = taxi;
    const on = $('ph-online');
    on.textContent = taxi.open ? 'На линии' : 'Не на линии'; on.setAttribute('aria-pressed', String(taxi.open));
    $('ph-idle').hidden = !$('job').hidden; $('ph-idle').classList.toggle('off', !taxi.open);
    this.set('ph-state', taxi.open ? 'Ищем пассажиров рядом' : 'Заказы не приходят');
    this.set('ph-day', day.trips ? `За смену ${rides(day.trips)}, ${tenge(day.money)}` : 'Пассажир называет цену, вы соглашаетесь или предлагаете свою');
    this.set('ph-sum', tenge(day.money));
    this.set('ph-sub', day.trips ? `${rides(day.trips)}, в среднем ${tenge(day.money / day.trips)}, чаевые ${tenge(day.tips)}` : 'Поездок пока не было');
    $('ph-rides').replaceChildren(...history.slice(0, 7).map((h) => {
      const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('b');
      a.textContent = `${h.name}, ${h.to}`; b.textContent = h.price ? tenge(h.price + h.tip) : 'не оплачено';
      li.append(a, b); return li;
    }));
    this.set('ph-stars', stars(purse.rating));
    const five = history.filter((h) => h.stars === 5).length, facts: [string, string][] = [['Всего поездок', String(purse.trips)], ['Лучшая поездка', tenge(purse.best)], ['Пятёрок в последних поездках', history.length ? `${five} из ${history.length}` : 'пока нет']];
    $('ph-facts').replaceChildren(...facts.map(([k, v]) => { const d = document.createElement('div'), t = document.createElement('dt'), q = document.createElement('dd'); t.textContent = k; q.textContent = v; d.append(t, q); return d; }));
    this.set('ph-tip', purse.rating >= 4.7 ? 'С такой оценкой пассажиры соглашаются на цену повыше.' : 'Везите плавно и без опозданий: с высокой оценкой платят больше.');
  }

  /** Остальные заказы ленты. */
  private list(): void {
    const { taxi } = this, box = $('job-feed');
    box.hidden = taxi.phase !== 'offer' || taxi.feed.length === 0;
    if (box.hidden) return;
    box.replaceChildren(...taxi.feed.map((j, i) => {
      const b = document.createElement('button'), who = document.createElement('span'), price = document.createElement('b');
      b.type = 'button';
      if (i === 0) { const k = document.createElement('kbd'); k.textContent = '5'; b.append(k); }
      who.textContent = `${j.to.title}, ${far(j.metres)}`; price.textContent = tenge(j.haggle.offer);
      b.append(who, price); b.addEventListener('click', () => { taxi.pick(i); });
      return b;
    }));
  }

  /** Карта поездки: главные улицы вокруг и путь от пассажира до места. */
  private plan(j: Job): void {
    const cv = $<HTMLCanvasElement>('job-map'), g = cv.getContext('2d')!, { path } = j, me = this.taxi.place0;
    let x0 = Math.min(me.x, j.from.x), x1 = Math.max(me.x, j.from.x), z0 = Math.min(me.z, j.from.z), z1 = Math.max(me.z, j.from.z);
    for (let i = 0; i < path.length; i += 2) { x0 = Math.min(x0, path[i]!); x1 = Math.max(x1, path[i]!); z0 = Math.min(z0, path[i + 1]!); z1 = Math.max(z1, path[i + 1]!); }
    // Горы сверху, как на мини-карте: «выше» значит к югу.
    const W = cv.width, H = cv.height, k = Math.min((W - 90) / Math.max(200, x1 - x0), (H - 64) / Math.max(120, z1 - z0)), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, X = (x: number) => W / 2 - (x - cx) * k, Y = (z: number) => H / 2 - (z - cz) * k;
    g.fillStyle = '#22323c'; g.fillRect(0, 0, W, H); g.lineCap = g.lineJoin = 'round';
    const rx = W / 2 / k + 30, rz = H / 2 / k + 30;
    for (const e of this.city.edges) {
      const l = e.line, a = l[0]!, b = l[1]!;
      if (e.rank < 1 || Math.abs(a - cx) > rx + 300 || Math.abs(b - cz) > rz + 300) continue;
      g.lineWidth = Math.max(1.2, e.width * k); g.strokeStyle = e.rank > 2 ? '#6d808a' : '#465963';
      g.beginPath(); for (let i = 0; i < l.length; i += 2) g[i ? 'lineTo' : 'moveTo'](X(l[i]!), Y(l[i + 1]!)); g.stroke();
    }
    for (const [w, c] of [[11, '#10181f'], [6.5, SUN]] as const) { g.lineWidth = w; g.strokeStyle = c; g.beginPath(); for (let i = 0; i < path.length; i += 2) g[i ? 'lineTo' : 'moveTo'](X(path[i]!), Y(path[i + 1]!)); g.stroke(); }
    const dot = (x: number, z: number, c: string, t: string) => { g.fillStyle = '#10181f'; g.beginPath(); g.arc(X(x), Y(z), 17, 0, 7); g.fill(); g.fillStyle = c; g.beginPath(); g.arc(X(x), Y(z), 13.5, 0, 7); g.fill(); g.fillStyle = '#10181f'; g.font = '700 17px "Avenir Next", "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, X(x), Y(z) + 1); };
    g.fillStyle = INK; g.strokeStyle = '#10181f'; g.lineWidth = 4; g.beginPath(); g.arc(X(me.x), Y(me.z), 9, 0, 7); g.stroke(); g.fill();
    dot(j.to.x, j.to.z, SUN, 'Б'); dot(j.from.x, j.from.z, SEA, 'А');
  }

  /** После загрузки сохранения деньги показываются сразу, без счётчика. */
  settle(): void { this.known = this.shown = this.taxi.purse.money; this.version = -1; }

  update(dt: number, driving: boolean): void {
    const { taxi } = this, { phase, job: j, purse, speech } = taxi;
    if (taxi.version !== this.version) { this.version = taxi.version; this.card(); }
    // Деньги добегают до новой суммы.
    if (purse.money !== this.known) { const d = purse.money - this.known; this.known = purse.money; this.gain.textContent = `${d > 0 ? '+' : '−'}${tenge(Math.abs(d))}`; this.gain.classList.add('on'); this.gainTimer = 3.2; }
    if (this.gainTimer > 0 && (this.gainTimer -= dt) <= 0) this.gain.classList.remove('on');
    if (this.shown !== purse.money) { const d = purse.money - this.shown; this.shown = Math.abs(d) < 5 ? purse.money : this.shown + d * Math.min(1, dt * 5); }
    this.set('money', tenge(Math.round(this.shown / 5) * 5));
    this.set('rating', `оценка ${stars(purse.rating)}`);
    if (j && phase !== 'done') {
      const left = phase === 'offer' ? taxi.wait / taxi.waitFull : phase === 'pickup' ? taxi.wait / taxi.waitFull : phase === 'ride' ? 1 - taxi.route.done / Math.max(1, taxi.route.total) : 1;
      this.bar.style.transform = `scaleX(${Math.min(1, Math.max(0, left)).toFixed(3)})`;
      this.bar.classList.toggle('hot', phase !== 'ride' && left < 0.25);
      if (phase === 'pickup') this.set('job-a', far(taxi.route.left));
      if (phase === 'ride') {
        this.set('job-b', far(taxi.route.left));
        this.mood.style.transform = `scaleX(${taxi.mood.toFixed(2)})`;
        this.mood.className = taxi.mood > 0.7 ? 'good' : taxi.mood > 0.4 ? '' : 'hot';
        const late = taxi.pace > 1.3;
        this.set('job-who', j.cargo ? `${j.client.name}: ${j.cargo}` : `${j.client.name}, ${taxi.fedUp ? 'хочет выйти' : late ? 'опаздывает' : trait(j.client)}`);
      }
    }
    // Реплика.
    if (speech.id !== this.spoken) { this.spoken = speech.id; this.speech.firstElementChild!.textContent = speech.who; this.speech.lastElementChild!.textContent = speech.text; }
    this.speech.classList.toggle('on', speech.t > 0);
    this.guide(driving);
  }

  private guide(driving: boolean): void {
    const { taxi } = this, own = this.rally?.goal ? this.rally : !taxi.target && this.way?.goal ? this.way : null, nav = own ?? taxi, s = nav.turn, live = driving && (own !== null || taxi.target !== null) && taxi.phase !== 'boarding' && nav.route.n > 1;
    this.turn.classList.toggle('on', live);
    if (!live) return;
    const left = s ? s.at - nav.route.done : nav.route.left, near = !own && !s && taxi.near, turn = nav.wrongWay && !near, kind = turn ? 'back' : !s || left > 600 ? 'straight' : Math.abs(s.turn) > 2.5 ? 'back' : s.turn > 0 ? 'left' : 'right';
    if (this.text.get('arrow') !== kind) { this.text.set('arrow', kind); $('turn-arrow').setAttribute('d', ARROWS[kind]); }
    this.set('turn-far', turn ? 'Развернитесь' : near ? 'Остановитесь здесь' : left < 15 ? 'Сейчас' : far(left));
    this.set('turn-name', near || turn ? '' : s ? `${sideOf(s)}${s.name ? ` по ${ofStreet(s.name, true)}` : ', во двор'}${s.way ? `, ${s.way}` : ''}` : own ? (own === this.rally ? 'до финиша' : `до места: ${own.goal!.title}`) : taxi.phase === 'ride' ? 'до места' : 'до пассажира');
  }

  /** Всё, что меняется только со сменой фазы или хода торга. */
  private card(): void {
    const { taxi } = this, { phase, job: j, receipt: r } = taxi, { job } = this;
    job.hidden = phase === 'free' || (!j && !r);
    job.dataset.phase = phase;
    this.pages(); this.list();
    if (job.hidden) return;
    this.set('job-title', j?.cargo ? HAUL[phase] : TITLE[phase]);
    $('mood').firstElementChild!.textContent = j?.cargo ? 'Груз' : 'Настроение';
    $('mood').hidden = phase !== 'ride';
    $('job-way').hidden = phase === 'done';
    if (phase === 'done' && r) {
      this.set('job-who', `${r.note}. Оценка ${r.stars} из 5`);
      this.price(r.price ? tenge(r.price + r.tip) : 'Без оплаты', r.tip ? `из них ${tenge(r.tip)} на чай` : '');
      this.set('job-fame', '');
      for (const id of ['job-yes', 'job-more', 'job-no']) this.key(id, '');
      $('job-raise').hidden = $('job-map').hidden = true;
      return;
    }
    if (!j) return;
    const { haggle: h, client: c, from, to } = j, offer = phase === 'offer';
    const f = fameOf(c), face = $('job-face');
    this.set('job-who', j.cargo ? `${c.name}: ${j.cargo}` : `${c.name}, ${trait(c)}`);
    this.set('job-fame', `★ ${stars(f.stars)}, ${rides(f.trips)}${j.street ? '. Голосует у дороги' : ''}`);
    face.textContent = c.name[0]!; face.style.background = faceOf(c);
    $('job-map').hidden = false;
    if (this.drawn !== j) { this.drawn = j; this.bidAt = 0; this.plan(j); }
    raises(h, this.bids);
    $('job-raise').hidden = !offer;
    this.chips.forEach((b, i) => { b.textContent = tenge(this.bids[i]!); b.setAttribute('aria-pressed', String(i === this.bidAt)); b.disabled = taxi.thinking > 0; });
    this.set('job-from', from.title); this.set('job-to', to.title);
    const going = phase === 'pickup' || phase === 'boarding';
    this.set('job-a', going ? far(taxi.route.left) : 'Откуда');
    this.set('job-b', going ? 'потом' : phase === 'ride' ? far(taxi.route.left) : 'Куда');
    this.price(tenge(offer ? h.offer : j.price), offer ? `${far(j.metres)}${j.street ? '' : `, до пассажира ${far(j.reach)}`}` : '');
    this.job.classList.toggle('cargo', j.cargo !== '');
    const wait = taxi.thinking > 0;
    $('job-keys').classList.toggle('wait', wait);
    this.key('job-yes', offer ? (wait ? `${c.name} думает…` : `Принять за ${tenge(h.offer)}`) : '');
    this.key('job-more', offer ? `Предложить ${tenge(this.bid)}` : '');
    this.key('job-no', offer ? 'Пропустить' : phase === 'pickup' ? 'Отменить заказ' : '');
  }
}
