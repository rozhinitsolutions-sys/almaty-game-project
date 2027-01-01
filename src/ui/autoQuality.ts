/** Ниже HARD играть тяжело, ниже AWFUL почти нельзя: спускаемся сразу на две ступени. */
const HARD = 26, AWFUL = 14;
/** Ровные 30 кадров: с какого запаса включаются, ниже какого порога уже не держатся, с какого держатся уверенно. */
const EVEN = { from: 33, floor: 25, calm: 28.5 };
/** Проба в половинах секунды: через сколько спокойных первая, предел ожидания после неудач, сколько длится, сколько плохих подряд её проваливают, как скоро после подъёма спуск ещё считается неудачей. */
const TRY = { wait: 40, most: 960, last: 20, bad: 3, soon: 240 };

/**
 * Решает, когда «Авто» меняет качество. Кадры могут идти медленно не из-за картинки: экономия заряда
 * в Safari держит 30 кадров, а бывает занят процессор. Тогда снижать бесполезно, и качество возвращается.
 * Но если играть почти нельзя, спускаемся до самого низа: там меньше машин и теней, это помогает и процессору.
 * Когда полной частоты не добиться, а на 30 сил хватает, просит ровные 30 (`even`): они приятнее скачков от 35 до 50.
 * Когда кадров долго хватает, пробует ступень лучше. Не вышло: возвращается и следующую пробу ждёт вдвое дольше, поэтому картинка не мигает.
 */
export class AutoQuality {
  tier: number;
  /** Ниже не спускается: снижение не помогает или ниже некуда. */
  done = false;
  /** Рисовать ровно 30 кадров в секунду. */
  even = false;
  private readonly last: number;
  /** Лучшая ступень, до которой «Авто» поднимается само, и лучшая при ровных 30. */
  private readonly top: number;
  private readonly evenTop: number;
  private slow = 0;
  private sum = 0;
  /** Кадров в секунду до прошлого снижения и ступень, с которой пошли бесполезные снижения. */
  private before = 0;
  private useless = 0;
  private from: number;
  /** После смены ступени первый замер не считается: в нём сама смена. */
  private settle = false;
  private calm = 0;
  private wait = TRY.wait;
  private trial = 0;
  private bad = 0;
  /** Сколько замеров прошло после последнего подъёма. */
  private since = TRY.soon;
  private backTier = 0;
  private backEven = false;

  /** Ниже некуда, а кадров всё равно мало. */
  get beaten(): boolean { return this.done && this.tier === this.last; }

  constructor(first: number, last: number, top = first, evenTop = last) { this.tier = this.from = first; this.last = last; this.top = Math.min(top, first); this.evenTop = evenTop; }

  /** Вызывается раз в полсекунды. wanted: ниже скольких кадров уже плохо при полной частоте. true: ступень изменилась. */
  sample(fps: number, wanted: number): boolean {
    if (this.settle) { this.settle = false; return false; }
    this.since++;
    const floor = this.even ? Math.min(EVEN.floor, wanted) : wanted;
    if (this.trial > 0) return this.judge(fps, floor);
    if (fps >= floor) return this.rise(fps, floor);
    this.calm = 0;
    // Сдались, потому что картинка была ни при чём. Если стало совсем тяжело, пробуем снова.
    if (this.done) { if (this.tier >= this.last || fps >= HARD || this.even) return false; this.done = false; this.before = 0; }
    this.sum += fps;
    if (++this.slow < (this.sum < AWFUL * this.slow ? 3 : 4)) return false;
    const now = this.sum / this.slow, hard = now < HARD;
    this.slow = this.sum = 0;
    // Ровных 30 ждать можно, только если сил на них с запасом и игрок сам не выбрал 30.
    const steady = !this.even && now >= EVEN.from && wanted > 30;
    if (this.before > 0) {
      if (now > this.before * 1.05) { this.useless = 0; this.from = this.tier; }
      else if (!hard && ++this.useless >= 2) { this.done = !steady; const back = this.tier !== this.from; if (steady) this.hold(); return back ? this.go(this.from) : false; }
    }
    this.before = now;
    if (this.since < TRY.soon) this.longer();
    if (steady && this.tier >= this.last - 1) { this.hold(); return false; }
    if (this.tier >= this.last) { this.done = true; return false; }
    return this.go(Math.min(this.last, this.tier + (now < AWFUL ? 2 : 1)));
  }

  private hold(): void { this.even = true; this.done = false; this.before = this.useless = this.calm = 0; this.settle = true; }
  /** Подъём оказался напрасным: следующий нескоро. */
  private longer(): void { this.wait = Math.min(TRY.most, this.wait * 2); this.since = TRY.soon; }
  private go(tier: number): true { this.tier = tier; this.settle = true; return true; }

  /** Кадров хватает. Если долго и с запасом, начинаем пробу: ступень лучше, а выше некуда — полная частота. */
  private rise(fps: number, floor: number): boolean {
    this.slow = this.sum = this.before = this.useless = 0; this.from = this.tier; this.done = false;
    if (fps < (this.even ? EVEN.calm : floor * 1.14)) { this.calm = 0; return false; }
    const better = this.tier > (this.even ? Math.max(this.top, this.evenTop) : this.top);
    if ((!better && !this.even) || ++this.calm < this.wait) return false;
    this.calm = this.bad = this.since = 0; this.trial = TRY.last; this.backTier = this.tier; this.backEven = this.even;
    if (better) return this.go(this.tier - 1);
    this.even = false; this.settle = true;
    return false;
  }

  /** Идёт проба. Провалилась: всё как было, и следующая нескоро. */
  private judge(fps: number, floor: number): boolean {
    this.bad = fps < floor ? this.bad + 1 : 0;
    if (this.bad < TRY.bad) { this.trial--; return false; }
    this.trial = 0; this.longer();
    this.even = this.backEven; this.settle = true;
    return this.tier !== this.backTier && this.go(this.backTier);
  }
}

/**
 * Какие кадры рисовать, чтобы промежутки были одинаковыми. Мерить только прошедшее время мало: при 30 из 60
 * попадаются промежутки 16, 33 и 50 мс. Поэтому узнаём шаг экрана и рисуем каждый второй (третий, четвёртый) его кадр.
 */
export class Pace {
  private readonly steps = new Float32Array(32).fill(1000 / 60);
  private readonly sorted = new Float32Array(32);
  private at = 0;
  private seen = 0;
  private drawn = 0;
  /** Шаг экрана, мс. */
  step = 1000 / 60;

  /** now: время кадра от браузера. true: этот кадр рисуем. */
  due(now: number, limit: number): boolean {
    const gap = now - this.seen; this.seen = now;
    if (gap > 2 && gap < 100) {
      this.steps[this.at] = gap;
      this.at = (this.at + 1) % 32;
      // Тяжёлые кадры занимают два шага экрана, поэтому верим коротким промежуткам.
      if (this.at % 8 === 0) { this.sorted.set(this.steps); this.sorted.sort();
        let sum = 0, n = 0;
        for (const g of this.sorted) if (g < this.sorted[4]! * 1.4) { sum += g; n++; }
        this.step = sum / n;
      }
    }
    const every = Math.max(1, Math.round(1000 / limit / this.step - 0.1));
    if (now - this.drawn < (every - 0.5) * this.step) return false;
    this.drawn = now;
    return true;
  }
}

const KEY = 'almaty.tier.v1';
/** С какой ступени начать: на одну лучше прошлой, вдруг тогда мешало что-то другое. */
export function recallTier(first: number, last: number): number {
  try { const t = Number(localStorage.getItem(KEY)); return Number.isInteger(t) && t > first && t <= last ? t - 1 : first; } catch { return first; }
}
export function rememberTier(tier: number): void { try { localStorage.setItem(KEY, String(tier)); } catch { /* хранилище недоступно */ } }
