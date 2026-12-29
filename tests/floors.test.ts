import { describe, expect, it } from 'vitest';
import { guessFloors } from '../tools/floors';
import { draft } from '../tools/houses';
import { metersToLonLat, packLine } from '../tools/map-config';
import type { Row } from '../tools/map-source';

let id = 1;
/** Прямоугольный дом с углом в точке x, z. */
const house = (x: number, z: number, w: number, d: number, more: Partial<Row>): Row => ({
  id: id++, class: 'apartments', t: 'Polygon', g: [packLine([[x, z], [x + w, z], [x + w, z + d], [x, z + d], [x, z]].map(([a, b]) => metersToLonLat(a!, b!)))], box: { x0: x, z0: z, x1: x + w, z1: z + d }, ...more,
}) as Row;
const floorsOf = (r: Row): number => draft(r)!.floors;

describe('этажность домов', () => {
  it('известная этажность не меняется, а неизвестная берётся у похожих домов рядом', () => {
    const near = [0, 1, 2, 3].map((i) => house(i * 90, 0, 60, 13, { floors: 9 })), far = [0, 1, 2, 3].map((i) => house(3000 + i * 90, 0, 60, 13, { floors: 5 }));
    const a = house(100, 60, 60, 13, {}), b = house(3100, 60, 60, 13, {}), high = house(200, 120, 60, 13, { height: 37 });
    const stats = guessFloors([...near, ...far, a, b, high]);
    expect(near.map(floorsOf)).toEqual([9, 9, 9, 9]);
    expect([floorsOf(a), floorsOf(b), floorsOf(high)]).toEqual([9, 5, 12]);
    expect(stats).toEqual({ exact: 8, height: 1, near: 2, kind: 0 });
  });

  it('без данных дом не становится башней, а частный дом остаётся низким', () => {
    const towers = [0, 1, 2, 3].map((i) => house(i * 60, 0, 30, 28, { floors: 35 })), a = house(60, 60, 30, 28, {}), hut = house(100, 60, 12, 10, { class: 'house' });
    guessFloors([...towers, a, hut]);
    expect(floorsOf(a)).toBe(14);
    expect(floorsOf(hut)).toBeLessThanOrEqual(2);
  });
});
