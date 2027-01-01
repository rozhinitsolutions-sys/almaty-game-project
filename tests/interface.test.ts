import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync('index.html', 'utf8'), css = readFileSync('src/ui/style.css', 'utf8');
const all = (re: RegExp, s = html): string[] => [...s.matchAll(re)].map((m) => m[1]!);

describe('интерфейс', () => {
  it('у каждого раздела меню есть содержание, номера не повторяются', () => {
    const tabs = all(/role="tab" data-pane="(\w+)"/g), panes = all(/class="pane" role="tabpanel" data-pane="(\w+)"/g);
    expect(tabs).toEqual(['story', 'trip', 'race', 'pals', 'look', 'set']); expect(panes).toEqual(tabs);
    const ids = all(/\sid="([\w-]+)"/g); expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
  });
  it('цветных оттенков два: свет и беда, остальное серое', () => {
    const vivid = new Set(all(/(#[0-9a-f]{6})(?:[0-9a-f]{2})?\b/gi, css).filter((h) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
      return Math.max(r, g, b) - Math.min(r, g, b) > 30;
    }));
    // #2a1c00 — тёмная надпись на жёлтой кнопке.
    expect([...vivid].sort()).toEqual(['#2a1c00', '#ff6248', '#ffc65c']);
  });
});
