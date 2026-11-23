/// <reference path="./raw.d.ts" />
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// Os scripts vão embutidos no código (o bundle do Electron é CJS, sem import.meta.url para achá-los em disco).
import installSh from './remote/install.sh?raw';
import statusSh from './remote/status.sh?raw';

/** Node privado do servidor (~/.escritorio-ia/runtime/node); o install.sh fixa a mesma versão. */
export const NODE_VERSION = 'v24.22.3';

export interface ServiceBundle { tarGzPath: string; version: string }

export interface RemoteStatus {
  os: string; arch: string; glibc: string | null; runtimeVersion: string | null; installedVersion: string | null;
  running: boolean; server: { port: number; token: string; serviceVersion: string } | null; activeTurns: number | null;
}

const BUNDLE_FILES = ['service.mjs', 'package.json', 'package-lock.json'];
/** A mesma regra que o install.sh aplica à versão que recebe em $1. */
const VERSION_RE = /^[0-9A-Za-z.+_-]+$/;
const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;
const STATUS_PREFIX = 'ESCRITORIO_STATUS ';
const REMOTE_SCRIPTS = { 'status.sh': statusSh, 'install.sh': installSh };

function readVersion(packageJson: string): string {
  let pkg: unknown;
  try {
    pkg = JSON.parse(readFileSync(packageJson, 'utf8'));
  } catch {
    throw new Error(`package.json do serviço ilegível: ${packageJson}`);
  }
  const version = (pkg as { version?: unknown } | null)?.version;
  if (typeof version !== 'string' || version === '') throw new Error('O package.json do serviço não tem versão.');
  if (!VERSION_RE.test(version)) throw new Error(`Versão inválida no package.json do serviço: ${version}`);
  return version;
}

/**
 * Empacota o dist do serviço (service.mjs, package.json e package-lock.json) num tar.gz em
 * `<outDir>/escritorio-ia-service-<versão>.tar.gz`, com a versão do package.json.
 */
export function buildServiceBundle(opts: { serviceDistDir: string; outDir: string; tarExe?: string }): ServiceBundle {
  for (const name of BUNDLE_FILES) {
    if (!existsSync(join(opts.serviceDistDir, name))) {
      throw new Error(`Falta ${name} em ${opts.serviceDistDir} (gere o serviço com packages/service/scripts/build.mjs).`);
    }
  }
  const version = readVersion(join(opts.serviceDistDir, 'package.json'));
  const tarExe = opts.tarExe ?? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  // Só nomes relativos no argv (cwd = dist) e o pacote pelo stdout: o caminho do repositório tem espaço e "ã".
  const data = execFileSync(tarExe, ['--format=ustar', '-czf', '-', ...BUNDLE_FILES], {
    cwd: opts.serviceDistDir, maxBuffer: MAX_BUNDLE_BYTES, windowsHide: true,
  });
  mkdirSync(opts.outDir, { recursive: true });
  const tarGzPath = join(opts.outDir, `escritorio-ia-service-${version}.tar.gz`);
  writeFileSync(tarGzPath, data);
  return { tarGzPath, version };
}

/** O texto de um dos scripts que rodam no servidor. */
export function readRemoteScript(name: 'status.sh' | 'install.sh'): string {
  return REMOTE_SCRIPTS[name];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTextOrNull(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535;
}

function toRemoteStatus(data: unknown): RemoteStatus | null {
  if (!isRecord(data)) return null;
  const { os, arch, glibc, runtimeVersion, installedVersion, running, server, activeTurns } = data;
  if (typeof os !== 'string' || typeof arch !== 'string' || typeof running !== 'boolean') return null;
  if (!isTextOrNull(glibc) || !isTextOrNull(runtimeVersion) || !isTextOrNull(installedVersion)) return null;
  if (activeTurns !== null && !isCount(activeTurns)) return null;
  let parsedServer: RemoteStatus['server'] = null;
  if (server !== null) {
    if (!isRecord(server)) return null;
    const { port, token, serviceVersion } = server;
    if (!isPort(port) || typeof token !== 'string' || token === '' || typeof serviceVersion !== 'string') return null;
    parsedServer = { port, token, serviceVersion };
  }
  return { os, arch, glibc, runtimeVersion, installedVersion, running, server: parsedServer, activeTurns };
}

/** Lê a última linha `ESCRITORIO_STATUS <json>` da saída do status.sh ou do install.sh. */
export function parseStatusOutput(stdout: string): RemoteStatus {
  // A mensagem nunca leva a saída: a linha de status carrega o token do serviço.
  const invalid = () => new Error('Resposta de status inválida do servidor');
  const line = stdout
    .split('\n')
    .map((text) => text.replace(/^\r+|\r+$/g, ''))
    .filter((text) => text.startsWith(STATUS_PREFIX))
    .at(-1);
  if (line === undefined) throw invalid();
  let data: unknown;
  try {
    data = JSON.parse(line.slice(STATUS_PREFIX.length));
  } catch {
    throw invalid();
  }
  const status = toRemoteStatus(data);
  if (status === null) throw invalid();
  return status;
}
