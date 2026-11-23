// Gera packages/service/dist/: service.mjs (bundle ESM), package.json e package-lock.json.
// A versão é <version do package.json>+<8 primeiros hex do sha256 do bundle gerado com um placeholder>.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const PLACEHOLDER = '0.0.0-placeholder';
const EXTERNAL = ['@anthropic-ai/claude-agent-sdk', 'ws'];

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

const outfile = path.join(dist, 'service.mjs');
await build({
  entryPoints: [path.join(root, 'src', 'main.ts')],
  outfile, bundle: true, platform: 'node', target: 'node24', format: 'esm', external: EXTERNAL,
  define: { __SERVICE_VERSION__: JSON.stringify(PLACEHOLDER) },
  legalComments: 'none',
});

const bundle = fs.readFileSync(outfile, 'utf8');
const hash = createHash('sha256').update(bundle).digest('hex').slice(0, 8);
const version = `${pkg.version}+${hash}`;
if (!bundle.includes(PLACEHOLDER)) throw new Error('O placeholder da versão não está no bundle.');
fs.writeFileSync(outfile, bundle.split(PLACEHOLDER).join(version));

const dependencies = Object.fromEntries(EXTERNAL.map((name) => {
  const wanted = pkg.dependencies?.[name];
  if (!wanted) throw new Error(`Dependência ${name} ausente no package.json do serviço.`);
  return [name, wanted];
}));
fs.writeFileSync(path.join(dist, 'package.json'), JSON.stringify(
  { name: 'escritorio-ia-service', version, private: true, type: 'module', dependencies }, null, 2) + '\n');

const npm = spawnSync('npm install --package-lock-only --ignore-scripts', { cwd: dist, shell: true, stdio: 'inherit' });
if (npm.status !== 0) throw new Error('npm install --package-lock-only falhou.');

console.log(`SERVICE_VERSION=${version}`);
