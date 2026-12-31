import { build as esbuild } from 'esbuild';
import { build as viteBuild } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });

console.log('[build] renderer (vite)');
await viteBuild({ configFile: path.join(root, 'vite.config.mts') });

console.log('[build] main + preload (esbuild)');
const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  logLevel: 'warning',
  sourcemap: false,
  minify: false,
};

await esbuild({
  ...common,
  entryPoints: [path.join(root, 'src/main/index.ts')],
  outfile: path.join(root, 'dist/main/index.cjs'),
});
await esbuild({
  ...common,
  entryPoints: [path.join(root, 'src/preload/index.ts')],
  outfile: path.join(root, 'dist/preload/index.cjs'),
});

console.log('[build] done -> dist/');
