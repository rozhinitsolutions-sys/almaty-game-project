// Проверяет готовую сборку и складывает её в архив для статического хостинга: npm run release
// С ключом --check ещё и открывает её в браузере из вложенной папки, как на GitHub Pages.
import { execFileSync } from 'node:child_process';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = 'dist', OUT = 'release', MB = 1e6;
const files = readdirSync(DIST, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(DIST.length + 1).replaceAll('\\', '/'));
const size = (f) => statSync(join(DIST, f)).size, sum = (l) => l.reduce((a, f) => a + size(f), 0);
const fail = (t) => { console.error('Ошибка:', t); process.exit(1); };

const page = readFileSync(join(DIST, 'index.html'), 'utf8');
for (const [, url] of page.matchAll(/(?:src|href)="([^"]+)"/g)) {
  if (/^(https?:|data:)/.test(url)) continue;
  if (!url.startsWith('./')) fail(`путь от корня сайта: ${url}`);
  if (!files.includes(url.slice(2))) fail(`нет файла ${url}`);
}
if (page.includes('<!--credits-->')) fail('в сборку не попали источники');
// У Cloudflare Pages предел 25 МБ на файл и 20 000 файлов.
for (const f of files) if (size(f) > 24 * MB) fail(`слишком большой файл ${f}`);
const FIRST = /^(index\.html|start\.webp|assets\/|textures-|data-[0-9a-f]+\/(index|city|net|far|land|cars|people)\.bin)/, first = files.filter((f) => FIRST.test(f));
const packed = first.reduce((a, f) => a + (/\.(js|css|html)$/.test(f) ? gzipSync(readFileSync(join(DIST, f))).length : size(f)), 0);
console.log(`файлов ${files.length}, всего ${(sum(files) / MB).toFixed(1)} МБ; до старта ${(packed / MB).toFixed(1)} МБ со сжатием скриптов, ${(sum(first) / MB).toFixed(1)} МБ без него`);
// Хостинги отдают скрипты сжатыми, данные и картинки сжаты заранее: считаем то, что идёт по сети.
if (packed > 25 * MB) fail('первая загрузка больше 25 МБ');

mkdirSync(OUT, { recursive: true });
// Имена с отпечатком меняются вместе с содержимым: их можно хранить год. Файл понимают Netlify и Cloudflare Pages, остальные его не заметят.
writeFileSync(join(DIST, '_headers'), ['/assets/*', '/data-*', '/textures-*'].map((p) => `${p}\n  Cache-Control: public, max-age=31536000, immutable\n`).join(''));
for (const f of ['CREDITS.md', 'README.md']) copyFileSync(f, join(DIST, f));
const zip = resolve(OUT, 'almaty-game-site.zip');
if (existsSync(zip)) rmSync(zip);
execFileSync('zip', ['-q', '-r', '-X', zip, '.'], { cwd: DIST });
console.log(`архив ${zip}, ${(statSync(zip).size / MB).toFixed(1)} МБ`);

if (process.argv.includes('--check')) {
  // Самый простой сервер: ничего не знает о .bin и не сжимает. Папка вложенная, адрес с точкой входа и без.
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp' }, BASE = '/games/almaty/';
  const missing = [];
  let bytes = 0;
  const server = createServer((q, r) => {
    const path = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = path.startsWith(BASE) ? join(DIST, path.slice(BASE.length) || 'index.html') : '';
    if (!f || !existsSync(f) || !statSync(f).isFile()) { missing.push(path); r.writeHead(404).end(); return; }
    bytes += statSync(f).size;
    r.writeHead(200, { 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream', 'Content-Length': statSync(f).size }); createReadStream(f).pipe(r);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const tab = await browser.newPage({ viewport: { width: 640, height: 400 } }), errors = [], t0 = Date.now();
  tab.on('pageerror', (e) => errors.push(String(e)));
  tab.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/No available adapters|running under WebGL2 backend|GL Driver Message/.test(m.text())) errors.push(m.text()); });
  await tab.goto(`http://127.0.0.1:${server.address().port}${BASE}`);
  await tab.waitForSelector('body[data-ready]', { timeout: 120000 });
  console.log(`открылась из вложенной папки за ${((Date.now() - t0) / 1000).toFixed(0)} с, скачано ${(bytes / MB).toFixed(1)} МБ, кнопка: ${await tab.textContent('#start-play')}`);
  await browser.close(); server.close(); server.closeAllConnections();
  if (missing.length || errors.length) fail([...missing.map((m) => `404 ${m}`), ...errors].join('\n'));
}
