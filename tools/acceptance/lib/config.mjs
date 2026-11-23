// A configuração do roteiro de aceite: modo (argumentos) e caminhos/prazos (ambiente). Nunca lê a senha: só o
// passo que a digita a lê (run.mjs, `takePassword`).
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isAsciiPath } from './text.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** As salas do aceite (Task 8): a pasta de trabalho dos testes e a do projeto só lido, em cópia e no modo Plano. */
export const ROOMS = {
  teste: { name: 'teste', path: '/root/escritorio-ia-teste' },
  orbit: { name: 'orbit', path: '/root/orbit-gabriel' },
};

export const MESSAGES = {
  fileTask: 'Crie o arquivo aceite-fase1.txt com o conteúdo ok e não faça mais nada.',
  fileTaskB: 'Crie o arquivo aceite-b.txt com o conteúdo ok.',
  count300: 'Conte de 1 a 300, um número por linha, sem usar ferramentas.',
  lastTopic: 'Em uma frase: qual foi o último assunto?',
  count200: 'Conte de 1 a 200, um número por linha, sem usar ferramentas.',
};

/** Prazos (ms). */
export const TIMEOUTS = {
  launch: 60_000,
  officeReady: 60_000,
  connect: 180_000,
  agentLaunch: 90_000,
  request: 240_000,
  turn: 300_000,
  settings: 60_000,
  notify: 240_000,
  streamStart: 240_000,
  awayLine: 120_000,
  importAnswer: 200_000,
  importGrace: 300_000,
  reconnect: 180_000,
  closeAgent: 60_000,
  quit: 60_000,
  gate: 30 * 60_000,
};

export const REMOTE = {
  reference: '~/.escritorio-ia/aceite-inicio',
  createReference: 'mkdir -p ~/.escritorio-ia && touch ~/.escritorio-ia/aceite-inicio',
  findNewer: "find /root/orbit-gabriel -newer ~/.escritorio-ia/aceite-inicio -not -path '*/.git/*' -print",
  findNewerAll: 'find /root/orbit-gabriel -newer ~/.escritorio-ia/aceite-inicio -print',
  checkFile: 'cat /root/escritorio-ia-teste/aceite-fase1.txt',
  checkNoB: 'test ! -e /root/escritorio-ia-teste/aceite-b.txt && echo aceite-b.txt ausente',
  cleanup: 'rm -f /root/escritorio-ia-teste/aceite-fase1.txt /root/escritorio-ia-teste/aceite-b.txt ~/.escritorio-ia/aceite-inicio',
};

const MODES = { '--dry': 'dry', '--attach-check': 'attach-check' };

/** O que `--only` exige já ter rodado antes (o passo 9, a limpeza, não depende de nada). */
export const STEP_NEEDS = { 1: [], 2: [1], 3: [1, 2], 4: [1, 2, 3], 5: [1, 2, 3], 6: [1, 2, 3], 7: [1, 2], 8: [1, 2, 3], 9: [] };

/** `--only 1,2,3`: lista de passos em ordem crescente, sem repetição e com o que cada um exige; ou o motivo da recusa. */
export function parseOnly(text) {
  const parts = String(text).split(',');
  const steps = [];
  for (const part of parts) {
    if (!/^[1-9]$/.test(part.trim())) return { error: `--only: passo inválido "${part}" (use números de 1 a 9 separados por vírgula)` };
    steps.push(Number(part.trim()));
  }
  for (let i = 1; i < steps.length; i++) {
    if (steps[i] <= steps[i - 1]) return { error: '--only: os passos devem estar em ordem crescente e sem repetição' };
  }
  for (const n of steps) {
    const missing = STEP_NEEDS[n].filter((d) => !steps.includes(d));
    if (missing.length > 0) return { error: `--only: o passo ${n} precisa dos passos ${missing.join(', ')}` };
  }
  return { steps };
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string[]} argv os argumentos depois do script
 */
export function readConfig(env, argv) {
  const errors = [];
  let mode = 'run';
  let only = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--only' || arg.startsWith('--only=')) {
      const value = arg === '--only' ? argv[++i] : arg.slice('--only='.length);
      if (only !== null) errors.push('--only repetido');
      else if (value === undefined) errors.push('--only precisa de uma lista (ex.: --only 1,2,3,5,9)');
      else {
        const parsed = parseOnly(value);
        if (parsed.error) errors.push(parsed.error);
        else only = parsed.steps;
      }
    } else if (arg in MODES && mode === 'run') mode = MODES[arg];
    else errors.push(`argumento desconhecido: ${arg}`);
  }

  const exe = env.ESCRITORIO_ACCEPT_EXE
    || path.join(REPO_ROOT, 'app', 'release', 'win-unpacked', 'Escritorio de IAs.exe');
  const hostAlias = env.ESCRITORIO_ACCEPT_HOST || 'vps-API';
  if (!/^[A-Za-z0-9._-]+$/.test(hostAlias)) errors.push(`ESCRITORIO_ACCEPT_HOST inválido: ${hostAlias}`);

  const tempParent = env.ESCRITORIO_ACCEPT_TEMP || os.tmpdir();
  if (!isAsciiPath(tempParent)) errors.push('a pasta temporária precisa de um caminho só com ASCII (ESCRITORIO_ACCEPT_TEMP)');

  const localAppData = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const knownHostsSource = env.ESCRITORIO_ACCEPT_KNOWN_HOSTS
    || path.join(localAppData, 'escritorio-ia', 'cli', 'known_hosts');

  let awayWaitMs = 90_000;
  if (env.ESCRITORIO_ACCEPT_AWAY_WAIT_S !== undefined && env.ESCRITORIO_ACCEPT_AWAY_WAIT_S !== '') {
    const s = Number(env.ESCRITORIO_ACCEPT_AWAY_WAIT_S);
    if (!Number.isInteger(s) || s < 10 || s > 3600) errors.push('ESCRITORIO_ACCEPT_AWAY_WAIT_S deve ser um inteiro entre 10 e 3600');
    else awayWaitMs = s * 1000;
  }

  const step7Gate = env.ESCRITORIO_ACCEPT_STEP7_GATE || null;
  if (step7Gate !== null && !path.isAbsolute(step7Gate)) errors.push('ESCRITORIO_ACCEPT_STEP7_GATE deve ser um caminho absoluto');

  return { mode, only, errors, exe, hostAlias, tempParent, knownHostsSource, awayWaitMs, step7Gate, rooms: ROOMS };
}

/** As pastas e arquivos da execução, dentro da pasta temporária (`root`). */
export function runPaths(root) {
  const appData = path.join(root, 'AppData', 'Roaming');
  const localAppData = path.join(root, 'AppData', 'Local');
  const appDir = path.join(appData, 'escritorio-ia');
  return {
    root,
    appData,
    localAppData,
    appDir,
    knownHosts: path.join(appDir, 'known_hosts'),
    hostsFile: path.join(appDir, 'hosts.json'),
    passwordsFile: path.join(appDir, 'passwords.json'),
    log: path.join(root, 'acceptance.log'),
  };
}

/** Variáveis que nunca passam para o app nem para os processos auxiliares do roteiro. */
export const STRIPPED_ENV = [
  'ELECTRON_RUN_AS_NODE', 'ESCRITORIO_SSH_PW', 'NODE_OPTIONS', 'ESCRITORIO_SMOKE', 'ESCRITORIO_SMOKE_FILE',
  'ESCRITORIO_HIDDEN_WINDOW', 'ESCRITORIO_ACCEPTANCE_LOG',
];

/** O ambiente de um processo auxiliar (PowerShell): o do roteiro sem senha nem ELECTRON_RUN_AS_NODE. */
export function helperEnv(env) {
  const out = { ...env };
  for (const name of STRIPPED_ENV) delete out[name];
  return out;
}

/** O ambiente do app: o do roteiro, sem senha, com APPDATA/LOCALAPPDATA temporários, janela escondida e o registro. */
export function appEnv(env, paths) {
  return {
    ...helperEnv(env),
    APPDATA: paths.appData,
    LOCALAPPDATA: paths.localAppData,
    ESCRITORIO_HIDDEN_WINDOW: '1',
    ESCRITORIO_ACCEPTANCE_LOG: paths.log,
  };
}

/** Chaves do Chromium que evitam o adormecimento da página numa janela que nunca aparece. */
export const CHROMIUM_ARGS = [
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--disable-background-timer-throttling',
];
