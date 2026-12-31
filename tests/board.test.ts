import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Board, parseEntry, TRACKS } from '../src/sim/board';

const NOW = 1_800_000_000, B = CONFIG.board;
const make = (id: string, name: string, laps: Record<number, number>, at = NOW): Board => { const b = new Board(id); b.mine(name, (i) => laps[i] ?? 0, at); return b; };
/** Как по сети: через текст. */
const send = (from: Board, to: Board, at = NOW): void => to.hear(JSON.parse(JSON.stringify(from.tell())), at);

describe('таблица рекордов', () => {
  it('строки по времени, место и лидер верны, каждый видит одно и то же', () => {
    const a = make('aaaaaaaa', 'Айдана', { 0: 170, 1: 200 }), b = make('bbbbbbbb', 'Санжар', { 0: 165.25, 7: 180 });
    send(a, b); send(b, a);
    expect(a.rows(0).map((r) => [r.place, r.name, r.time, r.me])).toEqual([[1, 'Санжар', 165.25, false], [2, 'Айдана', 170, true]]);
    expect(b.rows(0).map((r) => r.name)).toEqual(['Санжар', 'Айдана']); expect(a.rows(3)).toEqual([]);
    expect(a.crowns()[0]).toEqual({ name: 'Санжар', me: false, count: 2 }); expect(b.crowns()[0]!.me).toBe(true);
    expect(a.ahead(0, 170)!.name).toBe('Санжар'); expect(b.ahead(0, 165.25)).toBeNull();
  });
  it('рекорд доходит через общего друга и не гуляет по кругу', () => {
    const a = make('aaaaaaaa', 'А', { 0: 150 }), b = make('bbbbbbbb', 'Б', { 0: 160 }), c = make('cccccccc', 'В', { 0: 170 });
    send(a, b); send(b, c);
    expect(c.rows(0).map((r) => r.name)).toEqual(['А', 'Б', 'В']);
    const v = [b.version, c.version]; send(c, b); send(b, c); send(c, b); send(b, c);
    expect(c.version).toBe(v[1]); expect(b.version).toBe(v[0]! + 1); // Б узнал только про В
  });
  it('старый пересказ не отменяет новое время, «начать с нуля» стирает прежнее', () => {
    const a = make('aaaaaaaa', 'А', { 0: 150 }), b = make('bbbbbbbb', 'Б', { 0: 140 }), old = JSON.parse(JSON.stringify(a.tell())) as unknown;
    a.mine('А', (i) => (i ? 0 : 130), NOW + 50); send(a, b, NOW + 50); b.hear(old, NOW + 50);
    expect(b.rows(0)[0]).toMatchObject({ name: 'А', time: 130 });
    expect(b.news).toEqual([]); // знакомство с новым другом — не новость, что он быстрее
    a.mine('А', () => 0, NOW + 90); send(a, b, NOW + 90); expect(b.rows(0).map((r) => r.name)).toEqual(['Б']);
  });
  it('друг обошёл нас: сообщение один раз', () => {
    const a = make('aaaaaaaa', 'А', { 0: 150 }), b = make('bbbbbbbb', 'Б', { 0: 140 });
    send(a, b); expect(b.news.length).toBe(0);
    a.mine('А', () => 135, NOW + 5); send(a, b, NOW + 5); send(a, b, NOW + 5); expect(b.news).toEqual([{ name: 'А', track: 0, time: 135 }]);
    a.mine('А', () => 134, NOW + 9); send(a, b, NOW + 9); expect(b.news.length).toBe(1);
  });
  it('чужой мусор отбрасывается, себя через друга не подменить', () => {
    const laps = new Array<number>(TRACKS).fill(100), ok = { i: 'zzzzzzzz', n: 'Имя', a: NOW, l: laps };
    expect(parseEntry(ok, NOW)!.name).toBe('Имя');
    for (const x of [null, 5, {}, { ...ok, i: '<b>' }, { ...ok, a: NOW * 2 }, { ...ok, a: NaN }, { ...ok, l: [1] }, { ...ok, l: laps.map(() => 1) }, { ...ok, l: laps.map(() => '9') }, { ...ok, l: laps.map(() => -5) }]) expect(parseEntry(x, NOW)).toBeNull();
    expect(parseEntry({ ...ok, n: 'Длинное имя без конца и края\n' }, NOW)!.name.length).toBeLessThanOrEqual(B.name);
    const a = make('aaaaaaaa', 'А', { 0: 150 }); for (const x of [null, 1, { v: B.edition }, { v: B.edition + 1, e: [ok] }, { v: B.edition, e: [{ ...ok, i: 'aaaaaaaa', a: NOW + 9 }] }]) a.hear(x, NOW);
    expect(a.others.size).toBe(0); expect(a.rows(0)[0]!.time).toBe(150);
  });
  it('помнит между запусками, не разрастается и помещается в сообщение', () => {
    const a = make('aaaaaaaa', 'Имя из 16 букв!!', Object.fromEntries(Array.from({ length: TRACKS }, (_, i) => [i, 1000.25])));
    for (let k = 0; k < B.most + 20; k++) send(make(`friend${String(k).padStart(4, '0')}`, 'Шестнадцать букв', Object.fromEntries(Array.from({ length: TRACKS }, (_, i) => [i, 900.25 + k])), NOW + k), a, NOW + k);
    expect(a.others.size).toBe(B.most); expect(a.others.has('friend0000')).toBe(false);
    expect(new TextEncoder().encode(JSON.stringify(a.tell())).length).toBeLessThan(2300);
    const b = Board.recall(JSON.stringify(a.save()), 'newnewnew', NOW + 100); expect(b.me).toEqual(a.me); expect(b.others.size).toBe(B.most);
    for (const bad of [null, '{', '5', 'null', '{"v":1,"e":[1,null]}']) expect(Board.recall(bad, 'newnewnew', NOW).me.id).toBe('newnewnew');
  });
});
