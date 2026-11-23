// Gera o app e abre no Electron. Remove ELECTRON_RUN_AS_NODE do ambiente (terminais do VS Code o definem e o
// Electron rodaria como Node, sem janela).
//   node app/scripts/dev.mjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const build = spawnSync(process.execPath, [path.join(appDir, 'scripts', 'build.mjs')], { stdio: 'inherit', env });
if (build.status !== 0) process.exit(build.status ?? 1);

const electron = createRequire(import.meta.url)('electron'); // caminho do executável
const run = spawnSync(electron, [appDir, ...process.argv.slice(2)], { stdio: 'inherit', env });
process.exit(run.status ?? 0);
