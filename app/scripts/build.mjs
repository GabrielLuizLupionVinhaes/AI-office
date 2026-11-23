// Gera app/dist/: main.cjs e preload.cjs (esbuild, CJS), office/webview (vite build do webview-ui), office/assets
// (os assets do escritório, lidos pelo servidor) e service/ (o pacote instalado nos servidores + bundle.json).
//   node app/scripts/build.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(appDir, '..');
const dist = path.join(appDir, 'dist');
const webviewDir = path.join(root, 'vendor', 'pixel-agents', 'webview-ui');
const serviceDist = path.join(root, 'packages', 'service', 'dist');

// `import x from './arquivo?raw'` vira o texto do arquivo (o mesmo plugin de tools/connect.mjs).
const rawPlugin = {
  name: 'raw',
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, (args) => ({
      path: path.resolve(args.resolveDir, args.path.replace(/\?raw$/, '')),
      namespace: 'raw-file',
    }));
    b.onLoad({ filter: /.*/, namespace: 'raw-file' }, (args) => ({
      contents: fs.readFileSync(args.path, 'utf8'),
      loader: 'text',
    }));
  },
};

/**
 * Fora do bundle do main:
 * - `electron` (o próprio runtime);
 * - `bufferutil` e `utf-8-validate`: opcionais do `ws`, que os tenta com try/catch e segue sem eles;
 * - `@lydell/node-pty` e `node-pty`: o terminal local do vendor, desligado no app (PtySessionManager.disabled);
 * - `vscode`: o vendor só importa tipos dele.
 * Todo o resto (ws, fastify e @fastify/*, pngjs, zod, @xterm/*) entra no main.cjs: o pacote não precisa de
 * node_modules.
 */
const MAIN_EXTERNAL = ['electron', 'bufferutil', 'utf-8-validate', '@lydell/node-pty', 'node-pty', 'vscode'];

function step(name) {
  console.log(`\n== ${name}`);
}

function run(args, cwd) {
  const r = spawnSync(process.execPath, args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`Falhou (${r.status}): node ${args.join(' ')}`);
}

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

step('serviço (packages/service/dist)');
run([path.join(root, 'packages', 'service', 'scripts', 'build.mjs')], root);

step('pacote do serviço (dist/service)');
{
  // buildServiceBundle é TypeScript e importa scripts com ?raw: passa pelo esbuild antes de rodar.
  const tool = path.join(dist, '.build-tools', 'bundle.mjs');
  await build({
    entryPoints: [path.join(root, 'packages', 'connection', 'src', 'bundle.ts')],
    outfile: tool, bundle: true, platform: 'node', format: 'esm', target: 'node22',
    plugins: [rawPlugin], logLevel: 'warning',
  });
  const { buildServiceBundle } = await import(pathToFileURL(tool).href);
  const outDir = path.join(dist, 'service');
  const bundle = buildServiceBundle({ serviceDistDir: serviceDist, outDir });
  fs.writeFileSync(path.join(outDir, 'bundle.json'),
    `${JSON.stringify({ file: path.basename(bundle.tarGzPath), version: bundle.version }, null, 2)}\n`);
  fs.rmSync(path.dirname(tool), { recursive: true, force: true });
  console.log(`${path.basename(bundle.tarGzPath)} (${fs.statSync(bundle.tarGzPath).size} bytes), versão ${bundle.version}`);
}

step('processo principal (dist/main.cjs) e preload (dist/preload.cjs)');
await build({
  entryPoints: [path.join(appDir, 'src', 'main', 'main.ts')],
  outfile: path.join(dist, 'main.cjs'),
  bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  external: MAIN_EXTERNAL, plugins: [rawPlugin], logLevel: 'warning',
});
await build({
  // Preload com sandbox: só `electron` está disponível (plataforma browser: um import de Node falha no build).
  entryPoints: [path.join(appDir, 'src', 'preload', 'preload.ts')],
  outfile: path.join(dist, 'preload.cjs'),
  bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
  external: ['electron'], logLevel: 'warning',
});
for (const file of ['main.cjs', 'preload.cjs']) console.log(`${file}: ${fs.statSync(path.join(dist, file)).size} bytes`);

step('escritório (dist/office/webview)');
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
if (!fs.existsSync(viteBin)) throw new Error(`vite não encontrado em ${viteBin} (rode npm install).`);
run([viteBin, 'build', '--outDir', path.join(dist, 'office', 'webview'), '--emptyOutDir'], webviewDir);

step('assets do escritório (dist/office/assets)');
fs.cpSync(path.join(webviewDir, 'public', 'assets'), path.join(dist, 'office', 'assets'), { recursive: true });

console.log(`\nPronto: ${dist}`);
