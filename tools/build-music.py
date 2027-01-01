#!/usr/bin/env python3
"""Музыка радио и меню. Ноты и аранжировки свои, собраны кодом.
Живые инструменты: библиотека FluidR3 GM (лицензия MIT), играет fluidsynth; синтезаторы, ударные 808, эхо и сведение считаются здесь.
Нужны: apt install fluidsynth fluid-soundfont-gm ffmpeg; pip install numpy scipy.
  python3 tools/build-music.py            все треки в public/data/track-*.bin (внутри MP3)
  python3 tools/build-music.py kui drive  только названные
"""
import os, struct, subprocess, sys, tempfile
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve, sosfiltfilt

SR = 44100
SF = os.environ.get('SF2', '/usr/share/sounds/sf2/FluidR3_GM.sf2')
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'data')

MINOR, DORIAN, MIXO, MAJOR, PHRYG = [0, 2, 3, 5, 7, 8, 10], [0, 2, 3, 5, 7, 9, 10], [0, 2, 4, 5, 7, 9, 10], [0, 2, 4, 5, 7, 9, 11], [0, 1, 3, 5, 7, 8, 10]
hz = lambda p: 440 * 2 ** ((np.asarray(p, float) - 69) / 12)


class Song:
    def __init__(s, bpm, beats, seed=1, swing=0.0, tail=4.0):
        s.bpm, s.beat, s.swing, s.rnd = bpm, 60 / bpm, swing, np.random.default_rng(seed)
        s.n = int((beats * s.beat + tail) * SR); s.beats = beats
        s.mix = np.zeros((s.n, 2)); s.send = np.zeros((s.n, 2)); s.duck = np.ones(s.n); s.stems = {}

    # --- запись нот -------------------------------------------------------
    def sec(s, t):
        """Доли в секунды, со свингом восьмых."""
        b = np.floor(t); f = t - b
        if s.swing: f = np.where(f < 0.5, f * (1 + s.swing), 0.5 + 0.5 * s.swing + (f - 0.5) * (1 - s.swing))
        return (b + f) * s.beat

    def add(s, name, t, p, d, v=0.8, human=0.006):
        s.stems.setdefault(name, []).append((max(0, float(s.sec(t)) + s.rnd.normal(0, human)), int(p), float(d * s.beat), float(np.clip(v * s.rnd.normal(1, 0.06), 0.03, 1))))

    def line(s, name, text, root, scale, at, unit=0.5, v=0.8, oct=0, legato=0.95):
        """«3.2 4 5 r 0.4»: ступень лада и длина в единицах unit. Восклицательный знак — сильнее."""
        t = at
        for k in text.split():
            k, hard = k.rstrip('!'), k.endswith('!')
            a, _, b = k.partition('.')
            d = float(b or 1) * unit
            if a != 'r':
                i = int(a); s.add(name, t, root + 12 * (i // 7) + scale[i % 7] + 12 * oct, d * legato, min(1, v * (1.25 if hard else 1)))
            t += d
        return t

    def chord(s, name, at, notes, d, v=0.6, roll=0.0):
        for i, p in enumerate(notes): s.add(name, at + roll * i, p, d - roll * i, v * (1 - 0.03 * i), 0.004)

    # --- звук -------------------------------------------------------------
    def font(s, name, prog, drums=False):
        """Партия живым инструментом."""
        ev = []
        ch = 9 if drums else 0
        for t, p, d, v in s.stems.get(name, []):
            a = int(t * 1000); b = int((t + max(d, 0.03)) * 1000)
            ev += [(a, 1, bytes([0x90 | ch, p, max(1, int(v * 127))])), (b, 0, bytes([0x80 | ch, p, 0]))]
        ev.sort(key=lambda e: (e[0], e[1]))
        var = lambda n: bytes([n & 127]) if n < 128 else var(n >> 7)[:-1] + bytes([(n >> 7 & 127) | 128, n & 127]) if n < 16384 else bytes([(n >> 14) | 128, (n >> 7 & 127) | 128, n & 127])
        body = b'\x00\xff\x51\x03' + (1000000).to_bytes(3, 'big') + bytes([0, 0xC0 | ch, prog]); last = 0
        for t, _, m in ev: body += var(t - last) + m; last = t
        body += b'\x00\xff\x2f\x00'
        mid = b'MThd' + struct.pack('>IHHH', 6, 0, 1, 1000) + b'MTrk' + struct.pack('>I', len(body)) + body
        with tempfile.TemporaryDirectory() as d:
            open(d + '/a.mid', 'wb').write(mid)
            subprocess.run(['fluidsynth', '-ni', '-q', '-R', '0', '-C', '0', '-g', '0.6', '-r', str(SR), '-O', 's16', '-T', 'raw', '-F', d + '/a.raw', SF, d + '/a.mid'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            x = np.fromfile(d + '/a.raw', '<i2').reshape(-1, 2) / 32768
        y = np.zeros((s.n, 2)); k = min(len(x), s.n); y[:k] = x[:k]
        return y

    def synth(s, name, voice):
        """Партия своим синтезатором: voice(высота, секунды, сила) -> звук."""
        y = np.zeros((s.n, 2)); memo = {}
        for t, p, d, v in s.stems.get(name, []):
            key = (p, round(d, 3)); w = memo.get(key)
            if w is None: w = voice(p, d); w = memo[key] = w if w.ndim == 2 else np.stack([w, w], 1)
            a = int(t * SR); e = min(s.n, a + len(w)); y[a:e] += w[:e - a] * v
        return y

    def put(s, y, gain=1.0, pan=0.0, lo=None, hi=None, room=0.0, pump=0.0, width=1.0):
        if lo: y = sosfilt(butter(2, lo, 'high', fs=SR, output='sos'), y, axis=0)
        if hi: y = sosfilt(butter(2, hi, 'low', fs=SR, output='sos'), y, axis=0)
        if width != 1: m = y.mean(1, keepdims=True); y = m + (y - m) * width
        rms = np.sqrt(np.mean(y[np.abs(y).max(1) > 1e-4] ** 2)) if np.abs(y).max() > 1e-4 else 1
        y = y * (gain * 0.1 / rms)  # gain — громкость партии, а не её записи
        y = y * np.array([min(1, 1 - pan), min(1, 1 + pan)])
        if pump: y = y * (1 - pump * (1 - s.duck))[:, None]
        s.mix += y; s.send += y * room

    def kicks(s, name, depth=0.24):
        """Бочка поджимает остальное."""
        n = int(depth * SR); c = np.linspace(0, 1, n) ** 1.6
        for t, *_ in s.stems.get(name, []):
            a = int(t * SR); e = min(s.n, a + n); s.duck[a:e] = np.minimum(s.duck[a:e], c[:e - a])

    def done(s, file, seconds=2.2, wet=0.9, tone=(220, 6500), lufs=-15, rate='112k', fade=3.0):
        r = np.random.default_rng(5); n = int(seconds * 1.4 * SR); ir = r.normal(0, 1, (n, 2)) * np.exp(-6.9 * np.arange(n) / (seconds * SR))[:, None]
        pre = int(0.022 * SR); ir = np.vstack([np.zeros((pre, 2)), ir]); ir = sosfilt(butter(1, tone, 'band', fs=SR, output='sos'), ir, axis=0); ir /= np.sqrt((ir ** 2).sum(0))
        x = s.mix + wet * np.stack([fftconvolve(s.send[:, c], ir[:, c])[:s.n] for c in (0, 1)], 1)
        x = sosfilt(butter(2, 28, 'high', fs=SR, output='sos'), x, axis=0)
        # Общий компрессор: мягко держит пики вместе.
        env = np.sqrt(np.maximum(sosfiltfilt(butter(1, 9, 'low', fs=SR, output='sos'), (x ** 2).mean(1)), 1e-9)); th = np.percentile(env, 75); g = np.minimum(1, (th / env) ** 0.35)
        x = x * g[:, None]; x = np.tanh(x / np.percentile(np.abs(x), 99.7) * 0.85)
        k = int(fade * SR); x[-k:] *= np.linspace(1, 0, k)[:, None] ** 1.5
        raw = (np.clip(x * 0.9, -1, 1) * 32767).astype('<i2').tobytes(); path = os.path.join(OUT, f'track-{file}.bin')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '2', '-i', '-', '-af', f'loudnorm=I={lufs}:TP=-1.5:LRA=11', '-ar', str(SR), '-c:a', 'libmp3lame', '-b:a', rate, '-map_metadata', '-1', '-f', 'mp3', path], input=raw, check=True)
        print(f'{file}: {s.n / SR:.0f} с, {os.path.getsize(path) / 2**20:.2f} МБ', flush=True)


# --- свои голоса ----------------------------------------------------------
def env(n, a, d, sus, r, hold):
    t = np.arange(n) / SR; e = np.minimum(1, t / max(a, 1e-4)) * (sus + (1 - sus) * np.exp(-np.maximum(0, t - a) / d)); return e * np.where(t > hold, np.exp(-(t - hold) / r), 1)
def saw(f, n, ph=0.0):
    """Пила без зеркальных частот."""
    t = (np.arange(n) * f / SR + ph) % 1; dt = f / SR; y = 2 * t - 1
    a = t < dt; y[a] -= 2 * (t[a] / dt) - (t[a] / dt) ** 2 - 1
    b = t > 1 - dt; q = (t[b] - 1) / dt; y[b] -= q * q + 2 * q + 1
    return y
def sweep(x, f0, f1, tau, q=0.9):
    """Фильтр низких частот, который закрывается."""
    n = len(x); y = np.empty(n); z1 = z2 = 0.0; step = 32
    from math import tan, pi, exp
    for i in range(0, n, step):
        f = f1 + (f0 - f1) * exp(-i / SR / tau); g = tan(pi * min(f, 16000) / SR); k = 1 / q; a1 = 1 / (1 + g * (g + k))
        for j in range(i, min(n, i + step)):
            v3 = x[j] - z2; v1 = a1 * (z1 + g * v3); v2 = z2 + g * v1; z1 = 2 * v1 - z1; z2 = 2 * v2 - z2; y[j] = v2
    return y
R = np.random.default_rng(9)
def supersaw(cut, width=0.012, a=0.01, rel=0.25, voices=5):
    def f(p, d):
        n = int((d + rel * 5) * SR); o = []
        for side in (0, 1): o.append(sum(saw(hz(p) * (1 + width * (k / (voices - 1) - 0.5) * (1 if side else -1) * 1.1), n, R.random()) for k in range(voices)) / voices)
        return sosfilt(butter(2, min(cut, 15000), 'low', fs=SR, output='sos'), np.stack(o, 1), axis=0) * env(n, a, 0.6, 0.8, rel, d)[:, None]
    return f
def pluck(f0=5200, f1=500, tau=0.09, rel=0.09, det=0.006):
    return lambda p, d: sweep((saw(hz(p), n := int((d + rel * 5) * SR), 0.1) + saw(hz(p) * (1 + det), n, 0.6)) * 0.5, f0, f1, tau, 1.6) * env(n, 0.002, 0.2, 0.45, rel, d)
def reese(f0=900, f1=260, tau=0.16):
    return lambda p, d: np.tanh(1.5 * (sweep((saw(hz(p), n := int((d + 0.12) * SR), 0.2) + saw(hz(p) * 1.007, n, 0.7)) * 0.5, f0, f1, tau, 1.2) + 0.7 * np.sin(2 * np.pi * hz(p) * np.arange(n) / SR))) * env(n, 0.004, 0.3, 0.75, 0.03, d)
def sub808(p, d):
    n = int((d + 0.25) * SR); t = np.arange(n) / SR; f = hz(p) * (1 + 1.6 * np.exp(-t * 45)); return np.tanh(2.1 * np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 0.9)) * env(n, 0.002, 1, 1, 0.06, d)
def kick(p, d):
    n = int(0.42 * SR); t = np.arange(n) / SR; f = 47 + 150 * np.exp(-t * 38) + 900 * np.exp(-t * 260); y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 8); return np.tanh(1.8 * y) * np.minimum(1, (n - np.arange(n)) / 800)
def clap(p, d):
    n = int(0.45 * SR); t = np.arange(n) / SR; e = sum(np.where(t >= q, np.exp(-(t - q) * 170), 0) for q in (0, 0.011, 0.023)) + np.where(t > 0.032, np.exp(-(t - 0.032) * 15) * 0.7, 0)
    return sosfilt(butter(2, [750, 7500], 'band', fs=SR, output='sos'), R.normal(0, 1, n)) * e
def snare(p, d):
    n = int(0.4 * SR); t = np.arange(n) / SR; return 0.7 * np.sin(2 * np.pi * (185 * t + 3 * (1 - np.exp(-t * 60)))) * np.exp(-t * 22) + sosfilt(butter(2, 1400, 'high', fs=SR, output='sos'), R.normal(0, 0.6, n)) * np.exp(-t * 15)
def hat(p, d):
    n = int((0.35 if p == 46 else 0.07) * SR); t = np.arange(n) / SR; m = sum(np.sign(np.sin(2 * np.pi * f * t)) for f in (3170, 4330, 5510, 6230, 7390)) / 5
    return sosfilt(butter(3, 7200, 'high', fs=SR, output='sos'), m * 0.5 + R.normal(0, 0.5, n)) * np.exp(-t * (11 if p == 46 else 75))
def cowbell(p, d):
    n = int(0.35 * SR); t = np.arange(n) / SR; f = hz(p); return sosfilt(butter(2, [f * 0.8, 6500], 'band', fs=SR, output='sos'), np.sign(np.sin(2 * np.pi * f * t)) + np.sign(np.sin(2 * np.pi * f * 1.483 * t))) * (0.7 * np.exp(-t * 30) + 0.3 * np.exp(-t * 9))
def riser(s, name_gain, a, b):
    """Нарастающий шум перед припевом."""
    i, j = int(s.sec(a) * SR), int(s.sec(b) * SR); n = j - i; k = np.linspace(0, 1, n); x = R.normal(0, 1, (n, 2)); lo = sosfilt(butter(2, [900, 3000], 'band', fs=SR, output='sos'), x, axis=0); hi = sosfilt(butter(2, 5000, 'high', fs=SR, output='sos'), x, axis=0)
    y = np.zeros((s.n, 2)); y[i:j] = (lo * (1 - k)[:, None] + hi * k[:, None]) * (k ** 2.2)[:, None]; s.mix += y * name_gain; s.send += y * name_gain * 0.4
def echo(y, sec, back=0.42, n=5, lo=400):
    o = y.copy(); d = int(sec * SR); z = sosfilt(butter(1, lo, 'high', fs=SR, output='sos'), y, axis=0)
    for k in range(1, n + 1):
        if d * k >= len(y): break
        o[d * k:] += (z[:-d * k] if k % 2 == 0 else z[:-d * k, ::-1]) * back ** k
    return o
def strum(s, name, at, bars, roots, v=0.7, third=None):
    """Бой домбры: «та, та-та», нижняя струна тянет основной тон."""
    for b in range(bars):
        r = roots[b % len(roots)]
        for t, k in ((0, 1), (0.5, 0.6), (0.75, 0.7), (1, 0.9), (1.5, 0.6), (1.75, 0.7)):
            s.add(name, at + b * 2 + t, r, 0.24, v * k, 0.004)
            s.add(name, at + b * 2 + t + 0.02, r + 7, 0.24, v * k * 0.8, 0.004)


# --- треки ----------------------------------------------------------------
def kui():
    """Быстрый кюй, который переходит в танец."""
    s = Song(132, 264, 3); D = 50
    A = ['0 2 3.0.5 4 3 2', ]
    a1 = '4! 4.0.5 5.0.5 4 3 2! 3.0.5 4.0.5 3 2'; a1 = '4.1! 4.0.5 5.0.5 4.1 3.1'
    a1 = ['4! 4 5 4', '3! 2 3 4', '5! 4 3 2', '3! 1 2 0', '4! 4 5 7', '6! 5 4 5', '4! 3 2 1', '0.2! 0 0']
    b1 = ['7! 7 8 7', '6! 5 6 7', '9! 8 7 6', '7! 5 4 4', '7! 8 9 11', '9! 8 7 8', '7! 6 5 6', '7.2! 7 7']
    c1 = ['2! 4 2 4', '3! 5 3 5', '4! 6 5 4', '3! 2 1 2', '2! 4 2 4', '5! 7 6 5', '4! 3 4 1', '0.2! 0 0']
    def tune(name, bars, at, oct=0, v=0.85):
        for i, b in enumerate(bars):
            # Каждая нота — двойной удар: так играют кюй.
            t = at + i * 2
            for k in b.split():
                hard = k.endswith('!'); q, _, l = k.rstrip('!').partition('.'); n = float(l or 1) * 0.5; p = D + 12 * oct + 12 * (int(q) // 7) + DORIAN[int(q) % 7]
                s.add(name, t, p, n * 0.5, v * (1.15 if hard else 0.85), 0.003); s.add(name, t + n * 0.5, p, n * 0.45, v * 0.6, 0.003)
                s.add(name + 'L', t, D if int(q) < 9 else D + 5, n * 0.5, v * 0.55, 0.003); s.add(name + 'L', t + n * 0.5, D, n * 0.4, v * 0.38, 0.003)
                t += n
    sec = [(0, a1), (16, a1), (32, b1), (48, a1), (64, c1), (80, b1), (96, a1), (112, b1), (128, c1), (144, c1), (160, a1), (176, b1), (192, b1), (208, a1), (224, b1), (240, a1)]
    for at, q in sec:
        if at not in (128,): tune('dom', q, at, 1, 0.8 if at else 0.65)
    roots = {0: [38, 38, 41, 45, 38, 41, 45, 38], 1: [38, 41, 43, 45, 38, 43, 45, 38], 2: [38, 43, 45, 41, 38, 43, 45, 38]}
    for at, q in sec:
        r = roots[0 if q is a1 else 1 if q is b1 else 2]
        for i, p in enumerate(r):
            t = at + i * 2
            if at >= 32:
                for k in (0, 0.75, 1, 1.5): s.add('bass', t + k, p, 0.35, 0.85 if k == 0 else 0.6)
            if at >= 16: s.chord('str', t, [p + 12, p + 19, p + 24], 2.0, 0.4 if at < 96 else 0.55)
            if 16 <= at:
                s.add('drum', t, 45, 0.5, 0.9); s.add('drum', t + 0.75, 52, 0.3, 0.45); s.add('drum', t + 1, 50, 0.4, 0.7); s.add('drum', t + 1.5, 52, 0.3, 0.5)
            if at >= 96 and at != 128:
                for k in (0, 1): s.add('kick', t + k, 36, 0.2, 0.95, 0)
                s.add('clap', t + 1, 39, 0.2, 0.7, 0)
                for k in (0.5, 1.5): s.add('hat', t + k, 46, 0.1, 0.5, 0)
                for k in range(8): s.add('hat', t + k / 4, 42, 0.1, 0.35 if k % 2 else 0.5, 0)
    # Кобыз отвечает домбре, в тихой середине ведёт один.
    s.line('kob', '0.4 2.2 3.2 4.6 3.2 5.4 4.2 3.2 2.4 1.4', D, DORIAN, 64, 0.5, 0.7); s.line('kob', '7.3 8 9.4 8.2 7.2 6.4 7.4 5.2 4.2 7.8', D, DORIAN, 128, 0.5, 0.85); s.line('kob', '7.4 9.4 8.4 7.2 6.2 7.8 4.8', D, DORIAN, 176, 0.5, 0.75); s.line('kob', '7.4 9.4 11.4 9.2 8.2 7.8 7.8', D, DORIAN, 224, 0.5, 0.8)
    s.kicks('kick', 0.18); riser(s, 0.10, 88, 96); riser(s, 0.10, 152, 160)
    d = s.font('dom', 24) + 0.8 * s.font('domL', 24) + 0.35 * s.font('dom', 105)
    s.put(d, 1.5, 0.05, 90, None, 0.14); s.put(s.font('bass', 33), 0.95, 0, None, 1400, 0.02, 0.5); s.put(s.font('str', 48), 0.55, -0.1, 180, 7000, 0.35, 0.4, 1.3)
    s.put(s.font('drum', 117), 0.7, -0.12, None, 5000, 0.18); s.put(s.font('kob', 110), 0.75, 0.16, 200, 6500, 0.4)
    s.put(s.synth('kick', kick), 1.35, 0, None, None, 0); s.put(s.synth('clap', clap), 0.55, 0, 300, None, 0.25); s.put(s.synth('hat', hat), 0.28, 0.1, None, None, 0.05)
    s.done('kui', 1.9)

def foothills():
    """Вечер в предгорьях: медленно, домбра перебором, виолончель и флейта."""
    s = Song(76, 168, 7); A = 45
    prog = [(45, [0, 7, 12, 15, 19]), (41, [0, 7, 12, 16, 19]), (48, [0, 7, 12, 16, 19]), (43, [0, 7, 12, 16, 19])]; alt = [(50, [0, 7, 12, 15, 19]), (45, [0, 7, 12, 15, 19]), (41, [0, 7, 12, 16, 19]), (40, [0, 7, 10, 14, 19])]
    for bar in range(42):
        r, c = (alt if (bar // 8) % 3 == 2 else prog)[bar % 4]; t = bar * 4; last = bar >= 40
        for i, k in enumerate([0, 2, 3, 4, 3, 2, 3, 1]): s.add('dom', t + i * 0.5, r + c[k], 1.4, (0.72 if i == 0 else 0.5) * (1 if bar > 3 else 0.9), 0.012)
        if bar >= 4: s.chord('str', t, [r + c[1], r + c[2], r + c[3], r + c[4]], 4.1, 0.42 + 0.2 * (bar >= 24))
        if bar >= 8 and not last: s.add('bass', t, r - 12 if r > 43 else r, 2.6, 0.7); s.add('bass', t + 2.75, r - 5 if r > 43 else r + 7, 1.1, 0.5)
        if bar >= 16 and not last: s.add('drum', t, 41, 1, 0.55); s.add('drum', t + 2.5, 45, 1, 0.32); s.add('shake', t + 1, 70, 0.2, 0.3); s.add('shake', t + 3, 70, 0.2, 0.34)
    c1 = '4.3 3 2.4 r.2 4.2 5.2 4.2 2.6 1.2 2.2 1.2 0.4 r.4 2.2 4.2 3.8'; c2 = '7.3 6 4.4 r.2 4.2 5.2 7.2 8.6 7.2 6.2 5.2 4.6 r.2 3.2 2.2 0.8'
    s.line('cel', c1, A, MINOR, 32, 0.5, 0.75, 1); s.line('flu', c2, A, MINOR, 64, 0.5, 0.62, 2); s.line('cel', c2, A, MINOR, 96, 0.5, 0.85, 1); s.line('flu', c1, A, MINOR, 128, 0.5, 0.6, 2); s.line('cel', '2.8 3.8 4.8 4.8', A, MINOR, 128, 0.5, 0.6, 1)
    s.put(echo(s.font('dom', 24), s.beat * 0.75, 0.22, 3), 1.15, 0.08, 80, None, 0.3); s.put(s.font('str', 49), 0.62, 0, 170, 6000, 0.5, 0, 1.35); s.put(s.font('bass', 32), 0.7, 0, None, 1600, 0.05)
    s.put(s.font('cel', 42), 0.9, -0.16, 90, 7000, 0.45); s.put(s.font('flu', 73), 0.62, 0.18, 250, 8000, 0.55); s.put(s.font('drum', 116), 0.5, 0, None, 2500, 0.3); s.put(s.font('shake', 0, True), 0.16, 0.3, None, None, 0.3)
    s.done('foothills', 3.2, 1.0, lufs=-16)

EP1 = [(50, [0, 10, 15, 17, 24 - 5 + 2]), (43, [0, 10, 16, 21]), (48, [0, 11, 16, 19, 26]), (45, [0, 10, 15, 19, 26])]
def arbat():
    """Арбат после полуночи: мягкий бит, электропиано, вибрафон, треск пластинки."""
    s = Song(78, 176, 11, swing=0.16)
    ch = [(50, [53, 57, 60, 64]), (43, [53, 57, 59, 64]), (48, [52, 55, 59, 62]), (45, [52, 55, 60, 62])]; br = [(53, [52, 57, 60, 67]), (52, [50, 55, 59, 67]), (50, [53, 57, 60, 64]), (43, [53, 57, 59, 65])]
    for bar in range(44):
        r, c = (br if 16 <= bar < 24 or 36 <= bar < 40 else ch)[bar % 4]; t = bar * 4
        s.chord('ep', t, c, 2.3, 0.62, 0.012); s.chord('ep', t + 2.5, c, 1.2, 0.42, 0.01)
        if bar % 4 == 3: s.chord('ep', t + 3.5, [p + 1 for p in c] if bar % 8 == 7 else c, 0.45, 0.36)
        if 2 <= bar < 42: s.add('bass', t, r - 12, 1.6, 0.82); s.add('bass', t + 1.75, r - 12, 0.4, 0.45); s.add('bass', t + 2.5, r - 5 if bar % 2 else r, 0.9, 0.7); s.add('bass', t + 3.5, r - 2 if bar % 4 == 2 else r - 1, 0.4, 0.5)
        if 4 <= bar < 40 and bar not in (23,):
            s.add('kick', t, 36, 0.2, 0.9); s.add('kick', t + 2.5, 36, 0.2, 0.72); s.add('kick', t + 1.75, 36, 0.2, 0.35 if bar % 2 else 0.01)
            s.add('sn', t + 1.02, 40, 0.2, 0.62); s.add('sn', t + 3.02, 40, 0.2, 0.68); s.add('sn', t + 2.25, 40, 0.1, 0.12)
            for k in range(8): s.add('hh', t + k / 2, 42, 0.1, 0.42 if k % 2 == 0 else 0.26, 0.008)
            if bar % 4 == 3: s.add('hh', t + 3.5, 46, 0.3, 0.3)
    m1 = 'r.2 4 5 7.3 5 4.2 2.2 r.6 2 4 5.3 4 2.2 1.2 r.5'; m2 = 'r.1 9.2 8 7.2 5.2 7.4 r.5 5.2 4 5.2 4.2 2.4 r.3'; m3 = '7.3 8 9.2 11.2 9.6 r.2 8.3 7 5.2 7.2 4.6 r.2'
    for at, m, v in ((32, m1, 0.6), (48, m2, 0.62), (96, m1, 0.6), (112, m3, 0.62), (128, m2, 0.6)): s.line('vib', m, 60, MAJOR, at, 0.5, v, 0, 1.6)
    s.line('sax', '4.6 2.2 3.2 4.6 7.4 6.2 5.2 4.8 r.4 4.2 5.2 7.6 9.2 8.4 7.2 5.2 4.8', 60, MAJOR, 64, 0.5, 0.62, 0)
    s.line('sax', '9.4 8.2 7.2 5.4 7.4 4.8 r.4 5.2 7.2 8.6', 60, MAJOR, 144, 0.5, 0.55, 0)
    wob = lambda y: np.stack([np.interp(np.arange(s.n) + 26 * np.sin(2 * np.pi * 0.55 * np.arange(s.n) / SR) + 5 * np.sin(2 * np.pi * 6.1 * np.arange(s.n) / SR), np.arange(s.n), y[:, c]) for c in (0, 1)], 1)
    s.kicks('kick', 0.2)
    s.put(wob(s.font('ep', 4)), 1.15, 0, 120, 4200, 0.25, 0.25, 1.3); s.put(s.font('bass', 32), 1.05, 0, None, 1100, 0.02); s.put(s.font('kick', 32, True), 0.95, 0, None, 2200, 0.02); s.put(s.font('sn', 40, True), 0.62, 0.05, 150, 7500, 0.22); s.put(s.font('hh', 40, True), 0.26, 0.25, 500, 8500, 0.08)
    s.put(wob(echo(s.font('vib', 11), s.beat * 0.75, 0.3, 3)), 0.55, 0.2, 250, 6000, 0.4); s.put(s.font('sax', 66), 0.62, -0.12, 180, 4200, 0.45)
    n = R.normal(0, 1, (s.n, 2)); crack = np.zeros((s.n, 2)); at = R.integers(0, s.n, int(s.n / SR * 9)); crack[at] = R.exponential(1, (len(at), 1)) * R.choice([-1, 1], (len(at), 1)); s.mix += sosfilt(butter(2, [700, 6000], 'band', fs=SR, output='sos'), crack, axis=0) * 0.05 + sosfilt(butter(1, [300, 4000], 'band', fs=SR, output='sos'), n, axis=0) * 0.0012
    s.done('arbat', 1.7, 0.9, lufs=-16)

def rain():
    """Дождь на Достык: ночной джаз под быстрый брашный бит, гитара и труба с сурдиной."""
    s = Song(96, 208, 17, swing=0.22)
    ch = [(41, [56, 60, 63, 67]), (46, [56, 60, 62, 67]), (39, [55, 58, 62, 65]), (44, [55, 58, 60, 63]), (38, [53, 56, 60, 64 - 1]), (43, [53, 56, 59, 63]), (36, [51, 55, 58, 62]), (36, [52, 55, 58, 61])]
    W = {41: [0, 3, 7, 5], 46: [0, 4, 7, 10], 39: [0, 4, 7, 9], 44: [0, 4, 7, 5], 38: [0, 3, 6, 5], 43: [0, 4, 7, 5], 36: [0, 3, 7, 4]}
    for bar in range(52):
        r, c = ch[bar % 8]; t = bar * 4
        if bar % 2 == 0: s.chord('gtr', t, c, 1.4, 0.55, 0.02); s.chord('gtr', t + 2.5, c, 0.9, 0.4, 0.015)
        else: s.chord('gtr', t + 0.5, c, 0.7, 0.42, 0.015); s.chord('gtr', t + 2, c, 1.6, 0.5, 0.02)
        if 4 <= bar < 50:
            for k, q in enumerate(W[r]): s.add('bass', t + k, r + q - (12 if r > 40 and q > 6 else 0), 0.92, 0.8 if k == 0 else 0.68)
        if 4 <= bar < 48:
            for k in (0, 1, 1.5, 2, 3, 3.5): s.add('ride', t + k, 51, 0.5, 0.5 if k in (1, 3) else 0.34)
            s.add('hh', t + 1, 44, 0.1, 0.4); s.add('hh', t + 3, 44, 0.1, 0.44)
            for k in (1, 3): s.add('sn', t + k, 38, 0.3, 0.4 if bar >= 16 else 0.22)
            s.add('sn', t + 3.5 if bar % 2 else t + 2.5, 38, 0.2, 0.2); s.add('kick', t, 36, 0.2, 0.55); s.add('kick', t + 2.5, 36, 0.2, 0.4)
        if bar >= 24: s.chord('str', t, [p + 12 for p in c[1:]], 4, 0.4)
    h = '4.3 5 7.2 9.2 8.6 r.2 7.3 5 4.2 3.2 4.6 r.2'; g = 'r.2 7 8 9.3 11 9.2 8.2 7.6 r.3 5 7 8 7.2 5.2 4.4 r.2'
    for at, name, m, v in ((16, 'tr', h, 0.6), (32, 'tr', h, 0.62), (48, 'solo', g, 0.66), (64, 'solo', g, 0.66), (80, 'pno', g, 0.6), (112, 'tr', h, 0.68), (128, 'tr', g, 0.66), (144, 'pno', h, 0.58), (160, 'solo', g, 0.6), (176, 'tr', h, 0.6)):
        s.line(name, m, 53, DORIAN, at, 0.5, v, 1 if name == 'tr' else 0 if name == 'solo' else 1)
    s.put(s.font('gtr', 26), 0.85, -0.25, 110, 5000, 0.2); s.put(s.font('bass', 32), 1.1, 0, None, 2200, 0.03); s.put(s.font('ride', 40, True), 0.3, 0.3, 300, None, 0.1); s.put(s.font('hh', 40, True), 0.16, 0.3, 500, None, 0.05); s.put(s.font('sn', 40, True), 0.42, 0, 120, 8000, 0.2); s.put(s.font('kick', 40, True), 0.6, 0, None, 1800, 0.03)
    s.put(s.font('tr', 59), 0.72, 0.1, 250, 6500, 0.5); s.put(s.font('solo', 26), 0.72, 0.15, 150, 5500, 0.35); s.put(s.font('pno', 0), 0.66, -0.1, 120, 9000, 0.3); s.put(s.font('str', 48), 0.35, 0, 250, 5000, 0.5, 0, 1.4)
    s.done('rain', 1.8, 0.9, lufs=-16)

def drive():
    """Пятая передача: синтвейв для трассы."""
    s = Song(112, 240, 23); pr = [(45, [57, 60, 64]), (41, [57, 60, 65]), (48, [55, 60, 64]), (43, [55, 59, 62])]; br = [(41, [57, 60, 65]), (43, [59, 62, 67]), (45, [60, 64, 69]), (40, [56, 59, 64])]
    for bar in range(60):
        part = bar // 4; r, c = (br if part in (6, 7, 12, 13) else pr)[(bar // 1) % 4]; t = bar * 4; quiet = 24 <= bar < 28 or 44 <= bar < 48; drums = 8 <= bar < 58 and not quiet
        for k in range(16):
            if bar >= 4 and not quiet: s.add('bass', t + k / 4, r - 12 + (12 if k % 8 in (3, 6) else 0), 0.2, 0.85 if k % 4 else 0.55, 0)
            if bar >= 2: s.add('arp', t + k / 4, c[[0, 1, 2, 1][k % 4]] + (12 if k % 8 > 3 else 0) + 12, 0.17, (0.5 if k % 4 == 0 else 0.34) * (0.6 + 0.4 * min(1, bar / 12)), 0)
        s.chord('pad', t, [p for p in c] + [c[0] + 12], 4.05, 0.6)
        if drums:
            for k in range(4): s.add('kick', t + k, 36, 0.2, 1, 0); s.add('hat', t + k + 0.5, 46, 0.1, 0.5, 0)
            for k in range(16): s.add('hat', t + k / 4, 42, 0.1, 0.3 if k % 2 else 0.42, 0)
            s.add('sn', t + 1, 38, 0.2, 0.9, 0); s.add('sn', t + 3, 38, 0.2, 0.95, 0)
            if bar % 8 == 7:
                for k in range(8): s.add('sn', t + 2 + k / 4, 38, 0.1, 0.3 + k * 0.07, 0)
                for k, p in enumerate((50, 50, 47, 47, 45, 45, 43, 43)): s.add('tom', t + 2 + k / 4, p, 0.2, 0.7)
    l1 = '4.3 2 4.2 5.2 4.6 r.2 3.3 2 3.2 4.2 2.6 1.2'; l2 = '7.3 6 7.2 9.2 8.4 7.2 6.2 7.3 6 4.2 5.2 4.8'
    for at, m, v in ((64, l1, 0.7), (80, l2, 0.75), (112, l1, 0.7), (128, l2, 0.75), (144, l1, 0.72), (192, l2, 0.8), (208, l1, 0.75)): s.line('lead', m, 57, MINOR, at, 0.5, v, 1); s.line('lead', m, 57, MINOR, at, 0.5, v * 0.4, 0)
    s.kicks('kick', 0.26); [riser(s, 0.09, a, a + 8) for a in (24, 104, 184)]
    s.put(s.synth('bass', reese(1500, 320, 0.07)), 1.05, 0, None, 3500, 0, 0.55); s.put(echo(s.synth('arp', pluck(4600, 700, 0.07)), s.beat * 0.75, 0.4, 4), 0.5, 0, 250, None, 0.3, 0.5, 1.2); s.put(s.synth('pad', supersaw(2600, 0.014, 0.12, 0.4)), 0.62, 0, 160, None, 0.4, 0.75, 1.2)
    s.put(echo(s.synth('lead', supersaw(5200, 0.008, 0.012, 0.16, 3)), s.beat * 0.75, 0.34, 4), 0.72, 0, 220, 9000, 0.4, 0.2); s.put(s.synth('kick', kick), 1.5); s.put(s.synth('sn', snare), 0.82, 0, 120, None, 0.5); s.put(s.synth('hat', hat), 0.26, 0.12, None, None, 0.04); s.put(s.font('tom', 24, True), 0.6, 0, None, None, 0.45)
    s.done('drive', 2.0, 0.85, lufs=-14)

def bypass():
    """Ночная объездная: плотный хаус-фонк."""
    s = Song(128, 272, 29); F = 41; roots = [41, 41, 44, 39]
    cow = [(0, 0), (0.75, 0), (1.5, 3), (2, 2), (2.75, 0), (3.5, -2), (4, 0), (4.75, 0), (5.5, 5), (6, 3), (6.75, 2), (7.5, -2)]
    for bar in range(68):
        t = bar * 4; r = roots[(bar // 2) % 4]; hush = bar < 8 or 32 <= bar < 40; full = not hush and bar < 64
        if full or 4 <= bar < 7 or 36 <= bar < 39:
            for k in range(4): s.add('kick', t + k, 36, 0.2, 1, 0)
        if full:
            for k in (1, 3): s.add('clap', t + k, 39, 0.2, 0.9, 0)
            for k in range(4): s.add('hat', t + k + 0.5, 46, 0.1, 0.6, 0)
            for k in range(16): s.add('hat', t + k / 4, 42, 0.1, 0.4 if k % 4 == 2 else 0.24, 0)
            for k, q in ((0.5, 0), (0.75, 0), (1.5, 0), (1.75, 12), (2.5, 0), (2.75, 0), (3.5, 7), (3.75, 10)): s.add('bass', t + k, r - 12 + q, 0.22, 0.9, 0)
        if bar % 2 == 0 and (bar >= 2):
            for k, q in cow: s.add('cow', t + k, 65 + [0, 2, 3, 5, 7, 8, 10][q % 7] - (12 if q < 0 else 0), 0.3, 0.8 if k in (0, 4) else 0.6, 0)
        if bar >= 16 and bar % 1 == 0 and not hush: s.chord('stab', t + 0.75, [r + 24, r + 27 if r != 44 else r + 28, r + 31, r + 34], 0.3, 0.7); s.chord('stab', t + 2.5, [r + 24, r + 27 if r != 44 else r + 28, r + 31, r + 34], 0.4, 0.55)
        s.chord('pad', t, [r + 12, r + 19, r + 24, r + 27 if r != 44 else r + 28], 4, 0.6 if hush else 0.35)
    for at in (96, 192, 224): s.line('ld', '0.3 2 4.3 3 2.2 0.4 r.2 0.3 2 5.3 4 2.2 4.4 r.2', 53, MINOR, at, 0.5, 0.7, 1)
    s.line('dom', '0 0.0.5 1 2', 53, MINOR, 128, 0.5, 0.1); s.stems['dom'] = []
    for rep in range(2): s.line('dom', '7 7 8 7 4 4 5 4 2 4 2 1 0.2 r.2 7 7 8 9 11 9 8 7 8 7 5 4 7.2 r.2', 53, MINOR, 128 + rep * 16, 0.5, 0.8, 0)
    s.kicks('kick', 0.27); [riser(s, 0.1, a, a + 8) for a in (24, 152, 56)]
    s.put(s.synth('kick', kick), 1.65); s.put(s.synth('bass', reese(1300, 220, 0.09)), 1.15, 0, None, 3000, 0, 0.5); s.put(s.synth('clap', clap), 0.7, 0, 250, None, 0.3); s.put(s.synth('hat', hat), 0.33, 0.1, None, None, 0.05); s.put(s.synth('cow', cowbell), 0.6, -0.08, 300, 7500, 0.3, 0.3)
    s.put(s.synth('stab', supersaw(3200, 0.016, 0.004, 0.09)), 0.55, 0, 220, None, 0.4, 0.5, 1.2); s.put(s.synth('pad', supersaw(1300, 0.02, 0.4, 0.5)), 0.45, 0, 130, None, 0.5, 0.8, 1.2); s.put(echo(s.synth('ld', pluck(6500, 900, 0.14, 0.14)), s.beat * 0.75, 0.42, 4), 0.55, 0, 300, None, 0.4, 0.3); s.put(echo(s.font('dom', 24), s.beat * 0.75, 0.3, 3), 0.8, 0.05, 150, None, 0.35)
    s.done('bypass', 1.6, 0.8, lufs=-14)

def avenue():
    """Проспект: тяжёлый бит в половинном темпе, домбра ведёт тему."""
    s = Song(142, 304, 31); D = 50; rt = [38, 38, 34, 36]
    riff = '4! 4 5 4 2.2 4 2 1 2 0.2! 0 r 0.2'; riff2 = '7! 7 8 7 5.2 7 5 4 5 2.2! 4 r 2.2'
    for bar in range(76):
        t = bar * 4; r = rt[(bar // 2) % 4]; on = 8 <= bar < 36 or 44 <= bar < 72
        if bar % 2 == 0 and not (36 <= bar < 40): s.line('dom', riff if bar % 8 < 4 else riff2, D, MINOR, t, 0.5, 0.82 if on else 0.65, 1, 0.9)
        if on:
            s.add('sub', t, r, 1.9, 0.95, 0); s.add('kick', t, 36, 0.2, 1, 0)
            if bar % 2: s.add('sub', t + 2.5, r + (12 if bar % 4 == 3 else 0), 0.7, 0.85, 0); s.add('kick', t + 2.5, 36, 0.2, 0.9, 0)
            else: s.add('sub', t + 3, r + 3, 0.9, 0.8, 0); s.add('kick', t + 3, 36, 0.2, 0.85, 0)
            s.add('clap', t + 2, 39, 0.2, 1, 0); s.add('sn', t + 2, 38, 0.2, 0.7, 0)
            for k in range(8): s.add('hat', t + k / 2, 42, 0.1, 0.55 if k % 2 == 0 else 0.4, 0)
            if bar % 4 == 1:
                for k in range(6): s.add('hat', t + 3 + k / 6, 42, 0.05, 0.25 + k * 0.06, 0)
            if bar % 4 == 3:
                for k in range(8): s.add('hat', t + 1 + k / 8, 42, 0.05, 0.5 - k * 0.04, 0)
            s.add('hat', t + 3.5, 46, 0.1, 0.4, 0)
        if bar % 2 == 0: s.chord('cho', t, [r + 24, r + 31, r + 36], 8, 0.55 if bar >= 16 else 0.35); s.chord('str', t, [r + 12, r + 24], 8, 0.5)
        if bar >= 24 and on and bar % 2 == 0: s.chord('br', t, [r + 12, r + 19, r + 24], 0.9, 0.75); s.chord('br', t + 5, [r + 12, r + 19, r + 24], 0.5, 0.55)
        if bar >= 16 and bar % 4 == 0: s.add('pno', t, r, 6, 0.5); s.add('pno', t + 1.5, D + 24, 2, 0.35); s.add('pno', t + 3, D + 27, 2, 0.35); s.add('pno', t + 4.5, D + 31, 3, 0.35)
    s.line('kob', '4.8 2.4 3.4 4.12 r.4 7.8 5.4 4.4 2.12 r.4', D, MINOR, 144, 0.5, 0.8, 0); s.line('kob', '7.8 9.4 8.4 7.12 r.4 4.8 5.4 4.4 7.12 r.4', D, MINOR, 224, 0.5, 0.8, 0)
    s.kicks('kick', 0.16); riser(s, 0.09, 24, 32); riser(s, 0.11, 160, 176)
    s.put(s.font('dom', 24) + 0.3 * s.font('dom', 106), 1.15, 0.04, 110, None, 0.28); s.put(s.synth('sub', sub808), 1.35, 0, None, 1500, 0); s.put(s.synth('kick', kick), 1.2); s.put(s.synth('clap', clap), 0.75, 0, 250, None, 0.3); s.put(s.synth('sn', snare), 0.5, 0, 140, None, 0.25); s.put(s.synth('hat', hat), 0.33, 0.14, None, None, 0.04)
    s.put(s.font('cho', 52), 0.5, 0, 200, 5000, 0.6, 0.2, 1.4); s.put(s.font('str', 48), 0.5, 0, 120, 5000, 0.4, 0.3, 1.3); s.put(s.font('br', 61), 0.5, 0, 120, 6000, 0.35); s.put(s.font('pno', 0), 0.45, -0.15, 90, 7000, 0.5); s.put(s.font('kob', 110), 0.6, 0.15, 220, 6000, 0.5)
    s.done('avenue', 2.2, 0.85, lufs=-14)

def block():
    """Двор на Тимирязева: тёплый бум-бэп, пианино, контрабас и нарезка струнных."""
    s = Song(92, 208, 37, swing=0.14); ch = [(43, [58, 62, 65, 69]), (36, [58, 60, 64 - 1, 67]), (41, [57, 60, 63, 67]), (46, [57, 60, 62, 65])]
    for bar in range(52):
        r, c = ch[bar % 4]; t = bar * 4; on = 4 <= bar < 24 or 28 <= bar < 50
        s.chord('pno', t, c, 1.3, 0.62, 0.008); s.add('pno', t + 1.5, c[3] + 12, 0.4, 0.5); s.add('pno', t + 1.75, c[2] + 12, 0.5, 0.42); s.chord('pno', t + 2.5, c[1:], 1.2, 0.48, 0.008); s.add('pno', t + 3.5, c[1] + 12, 0.5, 0.42)
        if on:
            s.add('kick', t, 36, 0.2, 0.98); s.add('kick', t + 1.75, 36, 0.2, 0.7); s.add('kick', t + 2.25, 36, 0.2, 0.85 if bar % 2 else 0.01); s.add('sn', t + 1, 40, 0.2, 0.9); s.add('sn', t + 3, 40, 0.2, 0.92); s.add('sn', t + 3.75, 38, 0.1, 0.2)
            for k in range(8): s.add('hh', t + k / 2, 42, 0.1, 0.5 if k % 2 == 0 else 0.34)
            s.add('bass', t, r, 1.1, 0.9); s.add('bass', t + 1.75, r, 0.35, 0.6); s.add('bass', t + 2.25, r + 7 if r < 43 else r - 5, 0.6, 0.75); s.add('bass', t + 3, r + 10 if r < 43 else r - 2, 0.8, 0.65)
        if bar >= 12 and bar % 2: s.chord('str', t, [c[1] + 12, c[3] + 12], 0.5, 0.7); s.chord('str', t + 0.75, [c[1] + 12, c[3] + 12], 0.9, 0.6)
    for at, n, m in ((32, 'flu', '4.2 5 7.3 5.2 4.6 r.2 2.2 4 5.3 4.2 2.6 r.2'), (64, 'dom', '7 7 8 7 5 4 5.2 4 2 4 5 4.3 r 7 8 9 8 7 5 4.2 2 1 2 4 0.3 r'), (112, 'flu', '7.3 8 9.2 7.2 8.6 r.2 5.3 7 8.2 5.2 4.6 r.2'), (144, 'dom', '7 7 8 7 5 4 5.2 4 2 4 5 4.3 r 7 8 9 8 7 5 4.2 2 1 2 4 0.3 r'), (176, 'flu', '4.2 5 7.3 5.2 4.6 r.2 2.2 4 5.3 4.2 2.6 r.2')): s.line(n, m, 55, DORIAN, at, 0.5, 0.7, 1); s.line(n, m, 55, DORIAN, at + 16, 0.5, 0.6, 1)
    s.put(s.font('pno', 0), 1.0, -0.08, 130, 5200, 0.16); s.put(s.font('kick', 24, True), 1.2, 0, None, 3000, 0.02); s.put(s.font('sn', 24, True), 0.9, 0, 130, 8000, 0.14); s.put(s.font('hh', 24, True), 0.3, 0.2, 400, None, 0.05); s.put(s.font('bass', 32), 1.15, 0, None, 1000, 0.02)
    s.put(s.font('str', 48), 0.45, 0.15, 250, 5500, 0.3); s.put(s.font('flu', 73), 0.5, -0.18, 300, 6500, 0.4); s.put(echo(s.font('dom', 24), s.beat * 0.75, 0.26, 3), 0.75, 0.12, 150, None, 0.25)
    s.done('block', 1.4, 0.8, lufs=-15)

def theme():
    """Тема меню: рассвет над горами. Конец ложится на начало."""
    s = Song(84, 96, 41, tail=6); D = 50; pr = [(38, [62, 65, 69]), (46, [62, 65, 70]), (41, [60, 65, 69]), (48, [60, 64, 67])]
    for bar in range(24):
        r, c = pr[bar % 4]; t = bar * 4
        for i, k in enumerate([0, 2, 1, 2, 0, 2, 1, 2]): s.add('dom', t + i * 0.5, c[k] - (0 if i % 4 else 12), 1.2, 0.62 if i == 0 else 0.42, 0.01)
        s.chord('str', t, [r + 12, *c], 4.2, 0.35 + 0.35 * min(1, bar / 12)); s.add('low', t, r, 3.9, 0.6)
        if bar >= 8: s.add('tk', t, 38, 1, 0.75); s.add('tk', t + 1.5, 43, 1, 0.4); s.add('tk', t + 3, 41, 1, 0.5)
        if bar >= 12: s.chord('horn', t, c, 3.9, 0.55)
    s.line('cel', '4.4 5.2 4.2 2.8 3.4 2.2 1.2 2.8', D, MINOR, 16, 0.5, 0.7, 0); s.line('cel', '7.4 8.2 7.2 9.8 8.4 7.2 5.2 4.8', D, MINOR, 48, 0.5, 0.85, 0); s.line('flu', '7.4 8.2 7.2 9.8 8.4 7.2 5.2 4.8', D, MINOR, 64, 0.5, 0.6, 1)
    s.put(s.font('dom', 24), 0.95, 0.06, 90, None, 0.35); s.put(s.font('str', 49), 0.85, 0, 120, 7000, 0.5, 0, 1.3); s.put(s.font('low', 43), 0.6, 0, None, 900, 0.1); s.put(s.font('tk', 116), 0.8, 0, None, 3000, 0.35); s.put(s.font('horn', 60), 0.5, -0.15, 120, 4000, 0.5); s.put(s.font('cel', 42), 0.75, -0.1, 90, 7000, 0.45); s.put(s.font('flu', 73), 0.45, 0.2, 250, 8000, 0.5)
    s.done('theme', 3.0, 1.0, lufs=-17, rate='96k', fade=5)

ALL = dict(kui=kui, foothills=foothills, arbat=arbat, rain=rain, drive=drive, bypass=bypass, avenue=avenue, block=block, theme=theme)
if __name__ == '__main__':
    for n in sys.argv[1:] or ALL: ALL[n]()
