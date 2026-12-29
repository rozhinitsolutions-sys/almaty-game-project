import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Отпечаток содержимого папки: имена и байты всех файлов. */
const print = (dir: string): string => {
  const h = createHash('sha256');
  for (const f of readdirSync(dir).sort()) h.update(f).update(readFileSync(join(dir, f)));
  return h.digest('hex').slice(0, 8);
};
/**
 * Папки с картой и текстурами получают отпечаток в имени, как и скрипты. Иначе после обновления сайта
 * браузер смешал бы новую игру со старой картой из кэша, а хранить эти файлы можно сколько угодно.
 */
const FOLDERS = { data: 'public/data', textures: 'public/textures' } as const;
function versioned(): Plugin {
  const names = { data: 'data', textures: 'textures' };
  let out = 'dist';
  return {
    name: 'versioned-folders',
    config(_, { command }) {
      if (command === 'build') for (const k of ['data', 'textures'] as const) names[k] = `${k}-${print(FOLDERS[k])}`;
      return { define: { __FOLDERS__: JSON.stringify(names) } };
    },
    configResolved(c) { out = c.build.outDir; },
    closeBundle() { for (const k of ['data', 'textures'] as const) if (names[k] !== k) renameSync(join(out, k), join(out, names[k])); },
  };
}

const html = (s: string): string => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!).replace(/https?:\/\/[^\s,]*[^\s,.]/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`).replace(/`([^`]+)`/g, '$1');
/** Источники из CREDITS.md попадают в игру: этого требуют лицензии. Тексты лицензий библиотек лежат рядом. */
export function credits(md: string): string {
  const out: string[] = [];
  for (const line of md.split('\n')) {
    if (/^\|[-|\s]+\|$/.test(line) || !line.trim() || /^\| Что \|/.test(line) || line.startsWith('# ')) continue;
    if (line.startsWith('## ')) out.push(`<h2>${html(line.slice(3))}</h2>`);
    else if (line.startsWith('|')) { const [what, ...rest] = line.slice(1, -1).split('|').map((c) => c.trim()); out.push(`<p><b>${html(what!)}</b><br>${html(rest.join('. '))}</p>`); } else out.push(`<p>${html(line)}</p>`);
  }
  return out.join('\n');
}
const LIBS = ['three', '@dimforge/rapier3d-compat', 'earcut'] as const;
function sources(): Plugin {
  return {
    name: 'sources',
    transformIndexHtml: (page) => page.replace('<!--credits-->', () => credits(readFileSync('CREDITS.md', 'utf8'))),
    generateBundle() {
      const text = LIBS.map((l) => { const dir = join('node_modules', l), f = readdirSync(dir).find((n) => /^licen[cs]e/i.test(n)); return `${l}\n\n${f ? readFileSync(join(dir, f), 'utf8') : (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { license: string }).license}`; }).join('\n\n----------------\n\n');
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: text });
    },
  };
}

export default defineConfig({
  base: './', // статический хостинг из любой папки
  plugins: [versioned(), sources()],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
