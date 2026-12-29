/** Связь между игроками. Каждый рассказывает о себе, остальные слышат последнее. */
export interface Wire {
  /** Соединение установлено. */
  readonly live: boolean;
  send(state: Record<string, unknown>): void;
  /** Состояния всех остальных. */
  each(use: (id: string, state: unknown) => void): void;
}

interface Peer { readonly peer: string; readonly sameTab: boolean; readonly kind: string; readonly presence: Readonly<Record<string, unknown>> }
interface Room { presence(patch: Record<string, unknown>): Promise<void>; peers(): readonly Peer[]; connected(): boolean; onPeers(use: () => void, fail: (e: { code: string }) => void): () => void }
interface Host { use(name: string): Promise<unknown> }

/** Игра открыта по ссылке Claude: у страницы есть комната для всех, кто на ней сейчас. */
class RoomWire implements Wire {
  private readonly room: Room;
  private dead = false;
  constructor(room: Room) { this.room = room; room.onPeers(() => {}, (e) => { this.dead = true; console.warn('Связь с друзьями недоступна:', e.code); }); }
  get live(): boolean { return !this.dead && this.room.connected(); }
  send(state: Record<string, unknown>): void { if (!this.dead) this.room.presence({ g: state }).catch(() => undefined); }
  each(use: (id: string, state: unknown) => void): void { if (!this.dead) for (const p of this.room.peers()) if (!p.sameTab && p.kind === 'viewer' && p.presence.g) use(p.peer, p.presence.g); }
}

/** Две вкладки одного браузера (?online=tabs): так проверяется игра вдвоём без сети. */
class TabsWire implements Wire {
  readonly live = true;
  private readonly id = Math.random().toString(36).slice(2, 12);
  private readonly line = new BroadcastChannel('almaty.online');
  private readonly heard = new Map<string, { state: unknown; at: number }>();
  constructor() {
    this.line.onmessage = (e: MessageEvent<{ id: string; state: unknown }>) => { if (e.data.state) this.heard.set(e.data.id, { state: e.data.state, at: performance.now() }); else this.heard.delete(e.data.id); };
    addEventListener('pagehide', () => this.line.postMessage({ id: this.id, state: null }));
  }
  send(state: Record<string, unknown>): void { this.line.postMessage({ id: this.id, state }); }
  each(use: (id: string, state: unknown) => void): void { for (const [id, h] of this.heard) if (performance.now() - h.at < 15000) use(id, h.state); else this.heard.delete(id); }
}

/** null — играть вместе отсюда нельзя: игра лежит на обычном хостинге. */
export async function openWire(): Promise<Wire | null> {
  if (new URLSearchParams(location.search).get('online') === 'tabs') return new TabsWire();
  const host = (window as unknown as { claude?: Host }).claude;
  if (typeof host?.use !== 'function') return null;
  try { const room = await host.use('room'); return room ? new RoomWire(room as Room) : null; } catch { return null; }
}
/** Игра открыта внутри Claude: приглашают там кнопкой Share, а не ссылкой из адресной строки. */
export const inClaude = (): boolean => typeof (window as unknown as { claude?: Host }).claude?.use === 'function';
