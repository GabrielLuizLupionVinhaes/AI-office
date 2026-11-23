// Ferramenta de linha de comando de desenvolvimento: exercita o pacote inteiro contra um servidor real.
// Não é exportada por index.ts. Uso: node tools/connect.mjs <host> <status | smoke <cwd> | drop-test <cwd> | stop-service>
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AgentSummary, EventEnvelope, HostInfo } from '@escritorio-ia/protocol';
import { installAskpass } from './askpass.js';
import { buildServiceBundle, type ServiceBundle } from './bundle.js';
import { HostConnection, type HostState, type HostStatus } from './hostConnection.js';
import { InstallError } from './installer.js';
import { PasswordVault } from './passwordVault.js';
import { ServiceRequestError, type ServiceClient } from './serviceClient.js';
import { classifySshError, createSshExec, SshError } from './sshExec.js';
import { openTunnel, type Tunnel } from './tunnel.js';

export const USAGE = 'Uso: node tools/connect.mjs <host> <status | smoke <cwd> | drop-test <cwd> | stop-service>';

export type ParsedArgs =
  | { ok: true; host: string; command: 'status' | 'stop-service' }
  | { ok: true; host: string; command: 'smoke' | 'drop-test'; cwd: string }
  | { ok: false; error: string };

/** Pura: valida os argumentos antes de qualquer conexão existir. */
export function parseArgs(argv: string[]): ParsedArgs {
  const [host, command, ...rest] = argv;
  if (!host) return { ok: false, error: 'Informe o servidor.' };
  // O host vai ao ssh.exe sem "--": um host começando com "-" viraria opção.
  if (host.startsWith('-') || !/^[A-Za-z0-9._@-]+$/.test(host)) {
    return { ok: false, error: 'Servidor inválido: use apenas letras, números e . _ @ - (sem começar com "-").' };
  }
  if (!command) return { ok: false, error: 'Informe o comando.' };
  if (command === 'status' || command === 'stop-service') {
    if (rest.length > 0) return { ok: false, error: `O comando ${command} não aceita argumentos.` };
    return { ok: true, host, command };
  }
  if (command === 'smoke' || command === 'drop-test') {
    if (rest.length !== 1 || !rest[0]) return { ok: false, error: `O comando ${command} exige exatamente uma pasta (cwd).` };
    const cwd = rest[0];
    if (!cwd.startsWith('/') || cwd.includes('\\') || /^[A-Za-z]:/.test(cwd)) {
      return {
        ok: false,
        error: 'A pasta (cwd) deve ser um caminho absoluto do servidor, como /root/x. No Git Bash o Windows converte /root/x em C:/Program Files/...: use MSYS_NO_PATHCONV=1 antes do comando, ou rode pelo PowerShell.',
      };
    }
    return { ok: true, host, command, cwd };
  }
  return { ok: false, error: `Comando desconhecido: ${command}` };
}

/**
 * Pura: a pasta do auxiliar de senha da CLI, `<localAppData>\escritorio-ia\cli\askpass`. Nunca a do app
 * (`<localAppData>\escritorio-ia\askpass`): o .cmd do app liga ELECTRON_RUN_AS_NODE e o da CLI não, e reescrever o
 * do app com ele aberto faria o próximo login com senha abrir o Electron como app (senha vazia, login recusado).
 */
export function cliAskpassDir(localAppData: string): string {
  return `${localAppData.replace(/[\\/]+$/, '')}\\escritorio-ia\\cli\\askpass`;
}

/** Pura: sobre a sequência de seq na ordem de chegada, conta buracos e repetidos. */
export function contiguity(seqs: number[]): { gaps: number; duplicates: number } {
  let gaps = 0;
  let duplicates = 0;
  let max: number | null = null;
  for (const s of seqs) {
    if (max === null) { max = s; continue; }
    if (s <= max) { duplicates++; continue; }
    if (s > max + 1) gaps += s - max - 1;
    max = s;
  }
  return { gaps, duplicates };
}

/** Pura: conta reconexões (reconnecting seguido de connected) depois de armada, no momento da queda provocada. */
export function createReconnectCounter(): { arm(): void; onState(state: HostState): void; readonly count: number } {
  let armed = false;
  let pending = false;
  let count = 0;
  return {
    arm() { armed = true; },
    onState(state) {
      if (!armed) return;
      if (state === 'reconnecting') pending = true;
      else if (state === 'connected' && pending) { pending = false; count++; }
    },
    get count() { return count; },
  };
}

/** Roda no servidor por `bash -s` (chega pela entrada padrão). Não escreve nada; só manda TERM, nunca -9. */
export const STOP_SCRIPT = `set -euo pipefail
export LC_ALL=C

BASE="$HOME/.escritorio-ia"
APP="$BASE/service/app"
CANDS=()

# Mesma regra do bloco comum de install.sh: só é o nosso serviço quem passar por tudo isto.
is_our_service() {
  local pid="$1" app_dir='' proc_cwd='' arg='' count=0 first='' second=''
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  app_dir="$(cd "$APP" 2>/dev/null && pwd -P)" || return 1
  proc_cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null)" || return 1
  [ -n "$app_dir" ] && [ -n "$proc_cwd" ] && [ "$proc_cwd" = "$app_dir" ] || return 1
  while IFS= read -r -d '' arg || [ -n "$arg" ]; do
    count=$((count + 1))
    if [ "$count" -eq 1 ]; then first="$arg"; elif [ "$count" -eq 2 ]; then second="$arg"; fi
  done 2>/dev/null < "/proc/$pid/cmdline" || return 1
  [ "$count" -eq 2 ] || return 1
  case "$first" in node | */node) ;; *) return 1 ;; esac
  case "$second" in service.mjs | */service.mjs) ;; *) return 1 ;; esac
}

# Candidatos: a varredura de /proc; o pid do server.json também aparece nela. O primeiro filtro é o executável,
# um binário de "$BASE/runtime" (o Node privado), pelo readlink do link mágico /proc/<pid>/exe, que não faz I/O
# na montagem do processo nem pega a memória dele. O nome do processo não serve: no Node 24 o comm é "MainThread".
collect() {
  local entry='' pid='' exe='' runtime_dir=''
  CANDS=()
  runtime_dir="$(cd "$BASE/runtime" 2>/dev/null && pwd -P)" || return 0
  [ -n "$runtime_dir" ] || return 0
  for entry in /proc/[1-9]*; do
    pid="\${entry#/proc/}"
    exe="$(readlink "$entry/exe" 2>/dev/null)" || continue
    case "$exe" in "$runtime_dir"/*) ;; *) continue ;; esac
    if is_our_service "$pid"; then CANDS+=("$pid"); fi
  done
}

main() {
  local pid='' i=0
  collect
  if [ "\${#CANDS[@]}" -eq 0 ]; then
    echo 'ESCRITORIO_STOP nada_a_parar'
    return 0
  fi
  for pid in "\${CANDS[@]}"; do
    if is_our_service "$pid"; then
      kill -TERM "$pid" 2>/dev/null || true
    fi
  done
  while [ "$i" -lt 20 ]; do
    sleep 0.5 </dev/null
    collect
    if [ "\${#CANDS[@]}" -eq 0 ]; then
      echo 'ESCRITORIO_STOP parado'
      return 0
    fi
    i=$((i + 1))
  done
  echo 'ESCRITORIO_STOP nao_parou'
}

main
`;

const TERMINAL: readonly HostState[] = ['needs_password', 'auth_required', 'host_key_changed', 'unsupported', 'error'];
const SSH_EXE = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe';
const MIN = 60_000;

function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

function formatStatus(s: HostStatus): string {
  return `ESTADO ${s.state}${s.message ? `: ${s.message}` : ''}${s.deferredUpdate ? ' (atualização adiada)' : ''}`;
}

class CliFailure extends Error {}

/** Nunca devolve stderr de ssh nem a saída de um script (leva o token). */
function describeError(error: unknown): string {
  if (error instanceof CliFailure) return error.message;
  if (error instanceof ServiceRequestError) return `Falha do serviço (${error.code}): ${error.message}`;
  if (error instanceof SshError) return `Falha de SSH: ${error.kind}`;
  if (error instanceof InstallError) {
    const tail = error.logTail.split(/\r?\n/).filter(Boolean).slice(-10).map((l) => `LOG ${l}`).join('\n');
    return `Falha na instalação (${error.kind}): ${error.message}${tail ? `\n${tail}` : ''}`;
  }
  return `Falha inesperada${error instanceof Error ? ` (${error.name})` : ''}`;
}

async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer!: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CliFailure(`Tempo esgotado: ${what}.`)), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

interface Ctx {
  host: string;
  conn: HostConnection;
  exec: ReturnType<typeof createSshExec>;
  password: string | null;
  tunnel: { latest: Tunnel | null };
  reconnects: ReturnType<typeof createReconnectCounter>;
}

async function connectAndWait(ctx: Ctx, deadlineMs: number): Promise<ServiceClient> {
  let resolveOutcome!: () => void;
  const outcome = new Promise<void>((r) => (resolveOutcome = r));
  const check = (s: HostStatus) => { if (s.state === 'connected' || TERMINAL.includes(s.state)) resolveOutcome(); };
  ctx.conn.onStatus(check);
  // O prazo vale desde antes do connect(): a primeira tentativa também conta.
  await withTimeout((async () => {
    await ctx.conn.connect(ctx.password ? { value: ctx.password, remember: false } : undefined);
    check(ctx.conn.status);
    await outcome;
  })(), deadlineMs, 'a conexão não chegou a um resultado');
  const s = ctx.conn.status;
  const client = ctx.conn.client;
  if (s.state !== 'connected' || !client) {
    throw new CliFailure(`Sem conexão (${s.state})${s.message ? `: ${s.message}` : ''}`);
  }
  return client;
}

async function pickHaiku(client: ServiceClient): Promise<string> {
  const info = await client.request<HostInfo>({ type: 'host.info' });
  const model = info.models.find((m) => m.value.toLowerCase().includes('haiku'));
  if (!model) throw new CliFailure('Nenhum modelo Haiku disponível no servidor.');
  return model.value;
}

interface TurnEnd { subtype: string; resultText: string | null }

interface TurnWatch {
  agentId: string | null;
  seqs: number[];
  turnEnd: TurnEnd | null;
  unexpectedRequest: boolean;
  done: Promise<void>;
}

/** Assina os eventos em cada cliente novo (R8: antes do connect() dele). */
function watchTurn(conn: HostConnection, onDelta?: (count: number) => void): TurnWatch {
  let resolveDone!: () => void;
  let deltas = 0;
  const w: TurnWatch = {
    agentId: null, seqs: [], turnEnd: null, unexpectedRequest: false,
    done: new Promise<void>((r) => (resolveDone = r)),
  };
  conn.onClient((client) => {
    client.on('event', (env: EventEnvelope) => {
      if (w.agentId === null || env.agentId !== w.agentId) return;
      w.seqs.push(env.seq);
      const ev = env.event;
      if (ev.type === 'assistant_delta') {
        deltas++;
        onDelta?.(deltas);
      } else if (ev.type === 'request') {
        w.unexpectedRequest = true;
        client
          .request({ type: 'agent.respond', agentId: env.agentId, requestId: ev.request.requestId, decision: { kind: 'deny', message: 'smoke' } })
          .catch(() => undefined);
      } else if (ev.type === 'turn_end') {
        w.turnEnd = { subtype: ev.subtype, resultText: ev.resultText };
        resolveDone();
      }
    });
  });
  return w;
}

/** O cliente conectado agora, ou o da próxima conexão se vier em até `ms`; null se não vier. */
async function waitForClient(conn: HostConnection, ms: number): Promise<ServiceClient | null> {
  if (conn.client) return conn.client;
  let off = () => {};
  let timer: NodeJS.Timeout | undefined;
  try {
    await new Promise<void>((resolveWait) => {
      off = conn.onStatus((s) => { if (s.state === 'connected' || TERMINAL.includes(s.state)) resolveWait(); });
      timer = setTimeout(resolveWait, ms);
    });
  } finally {
    off();
    clearTimeout(timer);
  }
  return conn.client;
}

async function runChat(ctx: Ctx, cwd: string, text: string, turnMs: number, watch: TurnWatch, client: ServiceClient): Promise<void> {
  const model = await pickHaiku(client);
  const agent = await client.request<AgentSummary>({ type: 'agent.create', name: 'smoke', cwd, model, permissionMode: 'default' });
  watch.agentId = agent.agentId;
  log(`AGENTE ${agent.agentId} modelo ${model}`);
  try {
    await client.request({ type: 'agent.send', agentId: agent.agentId, text });
    await withTimeout(watch.done, turnMs, 'o turno não terminou');
  } finally {
    // Se a conexão caiu, espera (limitado) a volta para fechar o agente pelo cliente atual.
    const current = await waitForClient(ctx.conn, 60_000);
    if (!current) {
      process.stderr.write('Aviso: a conexão não voltou; o agente pode continuar no servidor (stop-service o encerra).\n');
    } else {
      await current.request({ type: 'agent.close', agentId: agent.agentId }).catch(() => undefined);
    }
  }
}

async function cmdStatus(ctx: Ctx): Promise<number> {
  const client = await connectAndWait(ctx, 15 * MIN);
  const info = await client.request<HostInfo>({ type: 'host.info' });
  log(`hostname ${info.hostname}`);
  log(`user ${info.user}`);
  log(`isRoot ${info.isRoot}`);
  log(`serviceVersion ${info.serviceVersion}`);
  log(`sdkVersion ${info.sdkVersion}`);
  log(`claudeCodeVersion ${info.claudeCodeVersion ?? '-'}`);
  log(`subscriptionType ${info.subscriptionType ?? '-'}`);
  log(`models ${info.models.map((m) => m.value).join(', ')}`);
  log(`permissionModes ${info.permissionModes.join(', ')}`);
  return 0;
}

async function cmdSmoke(ctx: Ctx, cwd: string): Promise<number> {
  const watch = watchTurn(ctx.conn);
  const client = await connectAndWait(ctx, 5 * MIN);
  await runChat(ctx, cwd, 'Diga apenas: ok', 180_000, watch, client);
  const end = watch.turnEnd;
  log(`TURN_END ${end?.subtype ?? '-'} ${end?.resultText ?? ''}`);
  if (watch.unexpectedRequest) {
    log('Pedido de permissão inesperado (negado).');
    return 1;
  }
  return end?.subtype === 'success' ? 0 : 1;
}

async function cmdDropTest(ctx: Ctx, cwd: string): Promise<number> {
  let dropped = false;
  const watch = watchTurn(ctx.conn, (count) => {
    if (!dropped && count >= 20) {
      dropped = true;
      ctx.reconnects.arm();
      log('Derrubando o túnel (processo do ssh).');
      ctx.tunnel.latest?.process.kill();
    }
  });
  const client = await connectAndWait(ctx, 5 * MIN);
  await runChat(ctx, cwd, 'Conte de 1 a 400, um número por linha.', 300_000, watch, client);
  const end = watch.turnEnd;
  const { gaps, duplicates } = contiguity(watch.seqs);
  log(`TURN_END ${end?.subtype ?? '-'}`);
  log(`RECONNECTS ${ctx.reconnects.count}`);
  log(`GAPS ${gaps}`);
  log(`DUPLICATES ${duplicates}`);
  return ctx.reconnects.count >= 1 && gaps === 0 && duplicates === 0 && end?.subtype === 'success' ? 0 : 1;
}

async function cmdStop(ctx: Ctx): Promise<number> {
  const r = await ctx.exec.run(ctx.host, 'bash -s', { password: ctx.password, stdin: STOP_SCRIPT, timeoutMs: 60_000 });
  const lines = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('ESCRITORIO_STOP '));
  for (const l of lines) log(l);
  if (r.code !== 0 || lines.length === 0) {
    log(`FALHA stop-service: código de saída ${r.code}, tipo ${classifySshError(r.stderr)}`);
  }
  return lines.some((l) => l === 'ESCRITORIO_STOP parado' || l === 'ESCRITORIO_STOP nada_a_parar') ? 0 : 1;
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (!args.ok) {
    process.stderr.write(`${args.error}\n${USAGE}\n`);
    return 2;
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) {
    process.stderr.write('LOCALAPPDATA não está definido.\n');
    return 1;
  }
  const password = process.env.ESCRITORIO_SSH_PW || null;
  delete process.env.ESCRITORIO_SSH_PW;

  const dataDir = join(localAppData, 'escritorio-ia', 'cli');
  mkdirSync(dataDir, { recursive: true });
  // Rodando do bundle em .state/, ou do fonte em packages/connection/src: acha a raiz do repositório.
  const here = fileURLToPath(import.meta.url);
  const repoRoot = here.includes(`${join('packages', 'connection', 'src')}`)
    ? resolve(here, '..', '..', '..', '..')
    : resolve(here, '..', '..');
  const serviceDistDir = join(repoRoot, 'packages', 'service', 'dist');
  let bundle: ServiceBundle = { tarGzPath: '', version: '' };
  try {
    // stop-service só usa o ssh: não exige o build do serviço.
    if (args.command !== 'stop-service') bundle = buildServiceBundle({ serviceDistDir, outDir: join(dataDir, 'bundle') });
  } catch (error) {
    if (!existsSync(serviceDistDir)) {
      process.stderr.write('O serviço ainda não foi compilado. Rode primeiro: node packages/service/scripts/build.mjs\n');
    } else {
      process.stderr.write(`Falha ao montar o pacote do serviço: ${(error as Error).message}\n`);
    }
    return 1;
  }
  const askpassCmd = installAskpass({ dir: cliAskpassDir(localAppData), runAsNode: false });
  const exec = createSshExec({
    sshExe: SSH_EXE, knownHostsFile: join(dataDir, 'known_hosts'), askpassCmd, askpassNodeExe: process.execPath,
  });
  const vault = new PasswordVault({
    file: join(dataDir, 'passwords.json'),
    cipher: {
      isAvailable: () => false,
      encrypt: () => { throw new Error('cifra indisponível'); },
      decrypt: () => { throw new Error('cifra indisponível'); },
    },
  });
  const tunnel: { latest: Tunnel | null } = { latest: null };
  const conn = new HostConnection({
    host: args.host, exec, vault, bundle,
    open: async (opts) => {
      const t = await openTunnel(opts);
      tunnel.latest = t;
      return t;
    },
  });
  const reconnects = createReconnectCounter();
  conn.onStatus((s) => {
    log(formatStatus(s));
    reconnects.onState(s.state);
  });

  const ctx: Ctx = { host: args.host, conn, exec, password, tunnel, reconnects };
  try {
    switch (args.command) {
      case 'status': return await cmdStatus(ctx);
      case 'smoke': return await cmdSmoke(ctx, args.cwd);
      case 'drop-test': return await cmdDropTest(ctx, args.cwd);
      case 'stop-service': return await cmdStop(ctx);
    }
  } catch (error) {
    process.stderr.write(`${describeError(error)}\n`);
    return 1;
  } finally {
    await conn.disconnect().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), () => process.exit(1));
}
