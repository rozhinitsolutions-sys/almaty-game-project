import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Chat, cleanText, parseNotes, soften } from '../src/sim/chat';

const C = CONFIG.online.chat;
describe('чат', () => {
  it('чужой текст чистится', () => {
    expect(cleanText('  привет\n\n друг\u0000\u202e ')).toBe('привет друг'); expect(cleanText(5)).toBe(''); expect(cleanText('\u200b\u200b')).toBe('');
    expect([...cleanText('аб'.repeat(400))].length).toBe(C.long); expect(cleanText('ааааааааааааа!')).toBe('ааааа!'); expect(cleanText('э' + '\u0301'.repeat(50)).length).toBeLessThan(5);
    expect(cleanText('<b>x</b>')).toBe('<b>x</b>'); // на страницу идёт только как текст
    expect(parseNotes([[1, 'а'], [2, ''], ['3', 'б'], [-1, 'в'], null, [4.5, 'г'], [7, 'да']])).toEqual([[7, 'да']]);
    expect(parseNotes({})).toEqual([]); expect(parseNotes(Array.from({ length: 99 }, (_, i) => [i + 1, 'т'])).length).toBe(C.carry);
  });
  it('грубые слова закрыты, обычные целы', () => {
    for (const bad of ['хуй', 'ХУЙНЯ', 'xуй', 'хуууйня', 'нахуй', 'блядь', 'бля', 'пиздец', 'п1здец'.replace('1', 'и'), 'ебать', 'заебал', 'ёбаный', 'сука', 'мудак', 'пидор', 'fuck', 'FUCKING', 'bitch', 'қотақ']) expect(soften(bad), bad).toMatch(/^.\*\*\*$/u);
    const fine = 'Рубля хватит, подстрахуй на учебе. Требуют небо, хлеб и сукно. Застрахуйте дебаты! Себе Ебру, колебания, победа, оскорблять, команда, мандарин, суки. Потребует барсука, гребля, художник, употреблять, хуже, худой, көше, жаңа, сигнал, class, hello, Essex, Scunthorpe'.replace(', суки', '');
    expect(soften(fine)).toBe(fine);
  });
  it('друг слышит всё новое один раз и не слышит сказанного до встречи', () => {
    const a = new Chat(), b = new Chat();
    a.say('до встречи', 0); expect(b.hear(5, 'Ая', parseNotes(a.mine), 1)).toBeNull(); expect(b.lines).toHaveLength(0);
    a.say('раз', 2); a.say('два', 2); expect(b.hear(5, 'Ая', parseNotes(a.mine), 3)!.text).toBe('два');
    expect(b.lines.map((m) => m.text)).toEqual(['раз', 'два']); expect(b.hear(5, 'Ая', parseNotes(a.mine), 4)).toBeNull(); expect(b.lines).toHaveLength(2);
  });
  it('частить нельзя ни самому, ни через чужую игру', () => {
    const a = new Chat(), b = new Chat(); let ok = 0;
    for (let i = 0; i < 10; i++) if (!a.say(`т${i}`, 1)) ok++;
    expect(ok).toBe(C.burst); expect(a.say('ещё', 1)).toContain('Слишком часто'); expect(a.say('ещё', 1 + C.span + 1)).toBe('');
    b.hear(5, 'Ая', [], 0); for (let i = 1; i < 40; i++) b.hear(5, 'Ая', [[i, `спам ${i}`]], 1 + i * 0.05); expect(b.lines.length).toBeLessThanOrEqual(C.burst + 1);
  });
  it('заглушенного не слышно, лента не растёт бесконечно', () => {
    const b = new Chat(); b.hear(5, 'Ая', [], 0); b.hear(5, 'Ая', [[1, 'привет']], 1); expect(b.lines).toHaveLength(1);
    b.mute(5, true); expect(b.silent(5)).toBe(true); expect(b.lines).toHaveLength(0); expect(b.hear(5, 'Ая', [[2, 'эй']], 20)).toBeNull();
    b.mute(5, false); expect(b.hear(5, 'Ая', [[2, 'эй'], [3, 'снова']], 40)!.text).toBe('снова');
    for (let i = 4; i < 60; i++) b.hear(5, 'Ая', [[i, `${i}`]], 40 + i * 10); expect(b.lines.length).toBe(C.keep);
  });
});
