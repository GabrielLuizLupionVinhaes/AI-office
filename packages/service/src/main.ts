import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { PROTOCOL_VERSION } from '@escritorio-ia/protocol';
import { AgentManager } from './agentManager.js';
import { createDispatcher } from './dispatcher.js';
import { writeJsonAtomic } from './files.js';
import { createHostInfo } from './hostInfo.js';
import { realSdk, type SdkAdapter } from './sdk.js';
import { startServer } from './server.js';
import { SERVICE_VERSION } from './version.js';

export class AlreadyRunningError extends Error {}

export interface RunServiceOptions {
  home: string; sdk: SdkAdapter; idleTimeoutMs?: number; heartbeatMs?: number; isRoot?: boolean;
  /** Se o pid vivo do server.json é este serviço (padrão: `isServiceProcess` com a pasta `<home>/service/app`). */
  isOurService?: (pid: number) => boolean;
}

/** O que o /proc do Linux diz de um processo. */
export interface ProcessInfo { args: string[]; cwd: string }

const IDLE_TIMEOUT_MS = 1_800_000;
const HEARTBEAT_MS = 10_000;
const HISTORY_IMPORT_LIMIT = 200;
const PRIVATE_DIR = 0o700; // servidor compartilhado: conversas, registro e token só para o dono

function pidAlive(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'; // existe, mas é de outro usuário
  }
}

function readLinuxProcess(pid: number): ProcessInfo | null {
  try {
    const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter((arg) => arg !== '');
    return { args, cwd: fs.readlinkSync(`/proc/${pid}/cwd`) };
  } catch {
    return null; // já saiu, ou é de outro usuário (o cwd só é legível pelo dono e pelo root)
  }
}

/**
 * Se um pid vivo é o serviço desta instalação. No Linux, só se roda `service.mjs` com a pasta do app como
 * diretório atual: um pid do server.json reaproveitado por outro programa não conta. Fora do Linux não há /proc
 * para conferir, e basta o pid estar vivo.
 */
export function isServiceProcess(
  pid: number, appDir: string, platform: NodeJS.Platform = process.platform,
  read: (pid: number) => ProcessInfo | null = readLinuxProcess,
): boolean {
  if (platform !== 'linux') return true;
  const info = read(pid);
  return info !== null && info.cwd === appDir && info.args.some((arg) => path.posix.basename(arg) === 'service.mjs');
}

/** O caminho sem links simbólicos, como o kernel mostra o cwd; o próprio caminho se ainda não existir. */
function realDir(dir: string): string {
  try {
    return fs.realpathSync(dir);
  } catch {
    return dir;
  }
}

function readRunningPid(file: string, isOurService: (pid: number) => boolean): number | null {
  let info: unknown;
  try {
    info = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null; // ausente ou ilegível: não há instância
  }
  const pid = (info as { pid?: unknown } | null)?.pid;
  // Vivo mas de outro programa (pid reaproveitado): o server.json é velho e será substituído.
  return pidAlive(pid) && isOurService(pid as number) ? (pid as number) : null;
}

/** Versão instalada do SDK: o pacote não exporta o package.json, então sobe da entrada principal até ele. */
export function sdkVersion(): string {
  const require = createRequire(import.meta.url);
  try {
    let dir = path.dirname(require.resolve('@anthropic-ai/claude-agent-sdk'));
    for (;;) {
      const file = path.join(dir, 'package.json');
      if (fs.existsSync(file)) {
        const pkg = JSON.parse(fs.readFileSync(file, 'utf8')) as { name?: string; version?: string };
        if (pkg.name === '@anthropic-ai/claude-agent-sdk' && pkg.version) return pkg.version;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch { /* cai no valor padrão abaixo */ }
  return 'desconhecida';
}

export async function runService(opts: RunServiceOptions): Promise<{ port: number; stop(): Promise<void> }> {
  const serviceDir = path.join(opts.home, 'service');
  const dataDir = path.join(serviceDir, 'data');
  const logsDir = path.join(serviceDir, 'logs');
  for (const dir of [serviceDir, dataDir, logsDir]) fs.mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR });
  fs.chmodSync(serviceDir, PRIVATE_DIR); // também a pasta de uma instalação anterior, criada aberta

  const serverFile = path.join(serviceDir, 'server.json');
  const appDir = path.join(serviceDir, 'app');
  const livePid = readRunningPid(serverFile, opts.isOurService ?? ((pid) => isServiceProcess(pid, realDir(appDir))));
  if (livePid !== null) throw new AlreadyRunningError(`O serviço já está rodando (pid ${livePid}).`);

  const logFile = path.join(logsDir, 'service.log');
  const log = (message: string): void => {
    try {
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
    } catch { /* o log nunca derruba o serviço */ }
  };

  const isRoot = opts.isRoot ?? (typeof process.getuid === 'function' && process.getuid() === 0);
  const token = randomBytes(32).toString('hex');
  const manager = new AgentManager({
    dataDir, sdk: opts.sdk, idleTimeoutMs: opts.idleTimeoutMs ?? IDLE_TIMEOUT_MS,
    historyImportLimit: HISTORY_IMPORT_LIMIT, isRoot,
  });
  manager.restore();

  const hostInfo = createHostInfo({
    sdk: opts.sdk, homeDir: os.homedir(), isRoot, user: os.userInfo().username, hostname: os.hostname(),
    serviceVersion: SERVICE_VERSION, sdkVersion: sdkVersion(),
    claudeCodeVersion: () => null, // ainda não há gancho que capture o claude_code_version do system/init
  });
  const server = await startServer({
    manager, dispatch: createDispatcher({ manager, sdk: opts.sdk, hostInfo }), token,
    serviceVersion: SERVICE_VERSION, log,
  });

  writeJsonAtomic(serverFile, {
    pid: process.pid, port: server.port, token, serviceVersion: SERVICE_VERSION,
    protocolVersion: PROTOCOL_VERSION, startedAt: new Date().toISOString(),
  });

  const stateFile = path.join(serviceDir, 'state.json');
  const beat = (): void => {
    try {
      writeJsonAtomic(stateFile, {
        pid: process.pid, serviceVersion: SERVICE_VERSION, activeTurns: manager.activeTurns(),
        agents: manager.list().length, updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      log(`[serviço] falha no batimento: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  beat();
  const timer = setInterval(beat, opts.heartbeatMs ?? HEARTBEAT_MS);
  log(`[serviço] iniciado: pid ${process.pid}, porta ${server.port}, versão ${SERVICE_VERSION}`);

  let stopped: Promise<void> | null = null;
  const stop = (): Promise<void> => {
    stopped ??= (async () => {
      clearInterval(timer);
      await manager.shutdown();
      await server.close();
      fs.rmSync(serverFile, { force: true });
      log('[serviço] encerrado');
    })();
    return stopped;
  };
  return { port: server.port, stop };
}

async function mainDirect(): Promise<void> {
  const home = process.env.ESCRITORIO_HOME || path.join(os.homedir(), '.escritorio-ia');
  let service: Awaited<ReturnType<typeof runService>>;
  try {
    service = await runService({ home, sdk: realSdk });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const shutdown = (): void => {
    void service.stop().finally(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void mainDirect();
}
