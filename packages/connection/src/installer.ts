import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { NODE_VERSION, parseStatusOutput, readRemoteScript, type RemoteStatus, type ServiceBundle } from './bundle.js';
import { classifySshError, SshError, type SshExec } from './sshExec.js';

export type InstallStep = 'checking' | 'uploading' | 'installing' | 'starting';
export interface EnsureResult { port: number; token: string; serviceVersion: string; deferredUpdate: boolean }

export class InstallError extends Error {
  constructor(public kind: 'unsupported' | 'install_failed' | 'start_failed', message: string, public logTail: string) {
    super(message);
    this.name = 'InstallError';
  }
}

const VERSION_RE = /^[0-9A-Za-z.+_-]+$/;
const TAIL_LINES = 40;
const SSH_FAILURE_CODE = 255;

type RunResult = { code: number; stdout: string; stderr: string };

/** As últimas linhas do stderr. Nunca do stdout: ele carrega o token do serviço. */
function tailOf(stderr: string): string {
  return stderr.replace(/\r/g, '').trimEnd().split('\n').slice(-TAIL_LINES).join('\n');
}

/** O resto da linha `ESCRITORIO_ERROR <tipo> ` no stdout, numa linha só; null se a linha não existir. */
function errorReason(stdout: string, kind: string): string | null {
  const prefix = `ESCRITORIO_ERROR ${kind}`;
  for (const raw of stdout.split('\n')) {
    const line = raw.replace(/\r/g, '').trim();
    if (line === prefix) return '';
    if (line.startsWith(`${prefix} `)) return line.slice(prefix.length + 1).trim();
  }
  return null;
}

/** O código 255 é falha do próprio ssh (conexão ou autenticação); qualquer outro é resultado do comando remoto. */
function assertSshReached(r: RunResult): void {
  if (r.code !== SSH_FAILURE_CODE) return;
  const kind = classifySshError(r.stderr);
  const message = kind === 'auth_failed' ? 'Senha recusada pelo servidor.' : 'Falha na conexão SSH com o servidor.';
  throw new SshError(kind, message, r.stderr);
}

/** `bash -c "$(…)" install <arg>`: o script segue gzip+base64 como argumento, porque o stdin leva o tar. */
function installCommand(arg: string): string {
  const b64 = gzipSync(readRemoteScript('install.sh')).toString('base64');
  return `bash -c "$(printf %s '${b64}' | base64 -d | gzip -dc)" install ${arg}`;
}

function toResult(server: NonNullable<RemoteStatus['server']>, deferredUpdate: boolean): EnsureResult {
  return { port: server.port, token: server.token, serviceVersion: server.serviceVersion, deferredUpdate };
}

async function readStatus(opts: { exec: SshExec; host: string; password: string | null }): Promise<RemoteStatus> {
  const r = await opts.exec.run(opts.host, 'bash -s', {
    password: opts.password, stdin: readRemoteScript('status.sh'), timeoutMs: 60_000,
  });
  assertSshReached(r);
  const unreadable = () => new InstallError('install_failed', 'Não foi possível ler o estado do servidor.', tailOf(r.stderr));
  if (r.code !== 0) throw unreadable();
  try {
    return parseStatusOutput(r.stdout);
  } catch {
    throw unreadable();
  }
}

function readFinalStatus(r: RunResult): EnsureResult {
  const tail = tailOf(r.stderr);
  if (r.code === 3) {
    const motivo = errorReason(r.stdout, 'unsupported') || 'motivo desconhecido';
    throw new InstallError('unsupported', `Este servidor não é compatível: ${motivo}`, tail);
  }
  if (r.code !== 0) {
    const motivo = errorReason(r.stdout, 'install_failed');
    throw new InstallError('install_failed', motivo ? `A instalação do serviço falhou: ${motivo}` : 'A instalação do serviço falhou.', tail);
  }
  let s: RemoteStatus;
  try {
    s = parseStatusOutput(r.stdout);
  } catch {
    throw new InstallError('install_failed', 'Resposta inválida do instalador.', tail);
  }
  if (!s.running || !s.server) throw new InstallError('start_failed', 'O serviço não iniciou no servidor.', tail);
  return toResult(s.server, false);
}

/** Confere o estado do servidor e instala, atualiza ou inicia o serviço quando preciso; devolve porta e token. */
export async function ensureService(opts: {
  exec: SshExec; host: string; password: string | null; bundle: ServiceBundle; onStep?: (step: InstallStep) => void;
}): Promise<EnsureResult> {
  const { exec, host, password, bundle, onStep } = opts;
  if (!VERSION_RE.test(bundle.version)) throw new InstallError('install_failed', 'Versão do pacote inválida.', '');

  onStep?.('checking');
  const s = await readStatus({ exec, host, password });

  if (s.running && s.server) {
    if (s.server.serviceVersion === bundle.version) return toResult(s.server, false);
    if (s.activeTurns === null || s.activeTurns > 0) return toResult(s.server, true);
  }

  const startOnly = !s.running && s.installedVersion === bundle.version && s.runtimeVersion === NODE_VERSION;
  let r: RunResult;
  if (startOnly) {
    onStep?.('starting');
    r = await exec.run(host, installCommand('--start-only'), { password, timeoutMs: 120_000 });
  } else {
    onStep?.('installing');
    r = await exec.run(host, installCommand(bundle.version), {
      password, stdin: readFileSync(bundle.tarGzPath), timeoutMs: 900_000,
    });
  }
  assertSshReached(r);
  return readFinalStatus(r);
}
