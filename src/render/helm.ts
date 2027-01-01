import { clamp } from '../world/math';

/** Руки на руле. Углы от верха обода, плюс налево, как и поворот руля. */
const H = {
  /** Во сколько раз руль повёрнут сильнее колёс, наибольшая скорость вращения, рад/с, и мягкость хода, 1/с. */
  ratio: 5.5, fastest: 9, soft: 20,
  /** Обычное место кисти и крайние: выше и ниже рука уже не тянется. */
  home: 1.38, high: 0.3, low: 2.35,
  /** Перехват: сколько секунд и насколько кисть отходит от обода, м. */
  swap: 0.24, lift: 0.05,
};
export interface Hand { side: 1 | -1; at: number; from: number; to: number; /** 0..1 — кисть в воздухе, 1 — держит. */ t: number }

/**
 * Руль перед водителем и кисти на нём. Кисть едет вместе с ободом, а когда дальше некуда, перехватывает его:
 * по одной, вторая в это время держит.
 */
export class Helm {
  turn = 0;
  private rate = 0;
  readonly hands: readonly [Hand, Hand] = [{ side: 1, at: H.home, from: 0, to: 0, t: 1 }, { side: -1, at: -H.home, from: 0, to: 0, t: 1 }];

  /** wheel — угол передних колёс. */
  update(wheel: number, dt: number): void {
    const want = clamp((wheel * H.ratio - this.turn) * H.soft, -H.fastest, H.fastest);
    this.rate += (want - this.rate) * (1 - Math.exp(-30 * dt));
    const step = this.rate * dt; this.turn += step;
    const still = Math.abs(this.rate) < 0.5 && Math.abs(this.turn) < 0.35;
    for (const [i, h] of this.hands.entries()) {
      if (h.t < 1) {
        h.t = Math.min(1, h.t + dt / H.swap); const k = h.t * h.t * (3 - 2 * h.t);
        h.at = h.from + (h.to - h.from) * k;
        continue;
      }
      h.at += step;
      const a = h.at * h.side, free = this.hands[1 - i]!.t >= 1;
      if (free && (a < H.high || a > H.low)) this.grab(h, a < H.high ? H.low - 0.25 : H.high + 0.25);
      else if (free && still && Math.abs(a - H.home) > 0.4) this.grab(h, H.home);
      // Вторая рука занята: ладонь скользит по ободу.
      h.at = h.side * clamp(h.at * h.side, H.high - 0.12, H.low + 0.12);
    }
  }
  private grab(h: Hand, to: number): void { h.from = h.at; h.to = to * h.side; h.t = 0; }
  /** Насколько кисть сейчас отошла от обода, м. */
  off(h: Hand): number { return h.t < 1 ? Math.sin(h.t * Math.PI) * H.lift : 0; }
  reset(): void { this.turn = this.rate = 0; for (const h of this.hands) { h.at = H.home * h.side; h.t = 1; } }
}
