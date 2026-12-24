import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import preact from '@preact/preset-vite';
import { defineConfig, type Plugin } from 'vite';

/** Do service workeru vloží seznam všech souborů aplikace a otisk verze. Mapové balíčky vynechá. */
function serviceWorker(): Plugin {
  return {
    name: 'mep-sw', apply: 'build', enforce: 'post',
    closeBundle() {
      const dist = join(import.meta.dirname, 'dist'), files: string[] = [];
      const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (f !== 'packs') walk(p); } else if (!/sw\.js$|\.map$/.test(f)) files.push(p); } };
      walk(dist);
      files.sort();
      const h = createHash('sha256'); for (const f of files) h.update(relative(dist, f)).update(readFileSync(f));
      const list = files.map((f) => relative(dist, f).replaceAll('\\', '/')).filter((f) => f !== 'index.html');
      const src = readFileSync(join(import.meta.dirname, 'src/sw.js'), 'utf8');
      writeFileSync(join(dist, 'sw.js'), src.replace('__VERSION__', h.digest('hex').slice(0, 12)).replace('/*__FILES__*/', JSON.stringify(['./', ...list]).slice(1, -1)));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [preact(), serviceWorker()],
  worker: { format: 'es' },
  build: { target: ['es2022', 'safari16.4'], chunkSizeWarningLimit: 2000 },
});
