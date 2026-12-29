import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('симуляция и мир не зависят от Three.js и браузера', () => {
  for (const dir of ['src/sim', 'src/world']) {
    for (const f of readdirSync(dir)) {
      const code = readFileSync(`${dir}/${f}`, 'utf8');
      expect(code, f).not.toMatch(/from 'three/);
      expect(code, f).not.toMatch(/\b(document|window)\./);
      expect(code, f).not.toMatch(/from '\.\.\/(render|ui|audio)/);
    }
  }
});
it('версии пакетов зафиксированы', () => {
  const p = JSON.parse(readFileSync('package.json', 'utf8'));
  for (const v of Object.values({ ...p.dependencies, ...p.devDependencies })) expect(v).toMatch(/^\d/);
});
