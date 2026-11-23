// Ferramenta de desenvolvimento (provisória até o Plano 2): implanta e controla o serviço no servidor vps-API.
// Uso: ESCRITORIO_SSH_PW=... node tools/dev-service.mjs <deploy|start|stop|status>
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, '..', 'packages', 'service', 'dist');
const NODE_PATH_PREFIX = 'PATH=$HOME/.escritorio-ia/runtime/node/bin:$PATH';
const TAR_EXE = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
const USAGE = 'Uso: node tools/dev-service.mjs <deploy|start|stop|status>';

const command = process.argv[2];
if (!['deploy', 'start', 'stop', 'status'].includes(command ?? '')) {
  console.error(USAGE);
  process.exit(2);
}
if (!process.env.ESCRITORIO_SSH_PW) {
  console.error('ESCRITORIO_SSH_PW não está definida; defina a senha do ssh antes de usar esta ferramenta.');
  process.exit(1);
}

const { runSsh } = await import('../spikes/fase0/local/ssh.mjs');

function show(result) {
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  return result.code;
}

async function deploy() {
  if (!existsSync(join(dist, 'service.mjs'))) {
    throw new Error('dist/ não existe; rode antes: node packages/service/scripts/build.mjs');
  }
  // tar do Windows: o tar do Git leria "C:" no -C como um host remoto.
  const tar = spawn(TAR_EXE, ['--format=ustar', '-czf', '-', '-C', dist, '.'], { windowsHide: true });
  tar.stderr.pipe(process.stderr);
  const upload = await runSsh(
    'mkdir -p ~/.escritorio-ia/service/app ~/.escritorio-ia/service/logs && tar -xzf - -C ~/.escritorio-ia/service/app',
    { stdin: tar.stdout },
  );
  if (show(upload) !== 0) return upload.code || 1;
  const install = await runSsh(
    `cd ~/.escritorio-ia/service/app && ${NODE_PATH_PREFIX} npm ci --omit=dev --ignore-scripts`,
    { timeoutMs: 600000 },
  );
  return show(install);
}

// Lê o pid do server.json com o node privado do servidor e envia SIGTERM (o serviço faz stop() e sai).
const STOP_SCRIPT =
  'f=~/.escritorio-ia/service/server.json; if [ -f "$f" ]; then ' +
  `pid=$(${NODE_PATH_PREFIX} node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).pid))" "$f") && ` +
  'kill "$pid" && echo "SIGTERM enviado ao pid $pid"; ' +
  'else echo "server.json não existe: o serviço não está rodando"; fi';

const remote = {
  start: () =>
    runSsh(
      `cd ~/.escritorio-ia/service/app && (${NODE_PATH_PREFIX} setsid nohup node service.mjs >> ../logs/service.log 2>&1 < /dev/null &)`,
    ),
  stop: () => runSsh(STOP_SCRIPT),
  status: () => runSsh('cat ~/.escritorio-ia/service/state.json 2>&1; echo'),
};

try {
  process.exit(command === 'deploy' ? await deploy() : show(await remote[command]()));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
