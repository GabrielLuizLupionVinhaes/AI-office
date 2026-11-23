// Roda a ferramenta de linha de comando da conexão: node tools/connect.mjs <host> <comando>
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = resolve(root, '.state', 'connect-cli.mjs');

// `import x from './arquivo?raw'` vira o texto do arquivo (o vitest/Vite já entende; o esbuild precisa disto).
const rawPlugin = {
  name: 'raw',
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, (args) => ({
      path: resolve(args.resolveDir, args.path.replace(/\?raw$/, '')),
      namespace: 'raw-file',
    }));
    b.onLoad({ filter: /.*/, namespace: 'raw-file' }, (args) => ({
      contents: readFileSync(args.path, 'utf8'),
      loader: 'text',
    }));
  },
};

await build({
  entryPoints: [resolve(root, 'packages/connection/src/cli.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['ws'],
  plugins: [rawPlugin],
  outfile,
  logLevel: 'warning',
});

const r = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
