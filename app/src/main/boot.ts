import * as fs from 'node:fs';
import * as path from 'node:path';

import type { Cipher, ServiceBundle } from '@escritorio-ia/connection';
import type { RemoteLauncher } from '../../../vendor/pixel-agents/server/src/types.js';
import { HostManager, type HostManagerDeps } from './hosts.js';
import { startOfficeServer, type OfficeServer } from './officeServer.js';
import { resolveAppPaths, type AppPaths } from './paths.js';
import { RemoteBridge, type AgentKey, type RemoteBridgeDeps } from './remoteBridge.js';
import { RoomStore } from './rooms.js';

export interface BootParts {
  paths: AppPaths;
  rooms: RoomStore;
  office: OfficeServer;
  bridge: RemoteBridge;
  hosts: HostManager;
}

export interface Booted extends BootParts {
  /** Desconecta os servidores (nenhum ssh.exe sobrevive) e fecha o escritório; uma vez só. */
  shutdown(): Promise<void>;
  /**
   * O fim da conexão automática (resolve também quando ela falha), para o resumo de ausência; null no modo de
   * verificação, que não conecta.
   */
  autoConnected: Promise<void> | null;
}

export interface BootDeps {
  env: NodeJS.ProcessEnv;
  homedir: string;
  /** A pasta do `main.cjs` (`dist/`): `office/` e `service/` ficam ao lado dele, no dev e no pacote. */
  distDir: string;
  /** Modo de verificação: sobe tudo, mas não conecta a nenhum servidor. */
  smoke: boolean;
  cipher: Cipher;
  /** O executável que roda o auxiliar de senha (no Electron, `process.execPath`). */
  nodeExe: string;
  runAsNode: boolean;
  /** Passo 7: IPC e janela. */
  createUi(parts: BootParts): Promise<void> | void;
  /** Um agente lançado pelo escritório: o app abre o chat dele. */
  onAgentLaunched?(key: AgentKey, officeAgentId: number): void;
  log?(message: string, error?: unknown): void;
  // Para os testes; o padrão é a peça real.
  startOffice?: (opts: Parameters<typeof startOfficeServer>[0]) => Promise<OfficeServer>;
  createBridge?: (deps: RemoteBridgeDeps) => RemoteBridge;
  createHosts?: (deps: HostManagerDeps) => HostManager;
}

const BUNDLE_MANIFEST = 'bundle.json';

/**
 * O pacote do serviço gerado pelo build (`dist/service/bundle.json` = `{ file, version }`, Ruling P3-R4): o app não
 * precisa de tar.exe nem do dist do serviço na máquina do usuário.
 */
export function readServiceBundle(dir: string): ServiceBundle {
  const missing = () => new Error(`Pacote do serviço ausente em ${dir} (gere com node app/scripts/build.mjs).`);
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(dir, BUNDLE_MANIFEST), 'utf-8');
  } catch {
    throw missing();
  }
  let manifest: { file?: unknown; version?: unknown } | null;
  try {
    manifest = JSON.parse(raw) as { file?: unknown; version?: unknown } | null;
  } catch {
    manifest = null;
  }
  const file = manifest?.file;
  const version = manifest?.version;
  // Só um nome de arquivo, ao lado do manifesto.
  const plainName = typeof file === 'string' && file !== '' && file !== '.' && file !== '..'
    && path.basename(file) === file && path.win32.basename(file) === file;
  if (!plainName || typeof version !== 'string' || version === '') {
    throw new Error(`Manifesto do pacote do serviço inválido: ${path.join(dir, BUNDLE_MANIFEST)}`);
  }
  const tarGzPath = path.join(dir, file as string);
  if (!fs.existsSync(tarGzPath)) throw missing();
  return { tarGzPath, version };
}

/**
 * Sobe o app na ordem das resolutions da Task 7: salas → escritório (com um `RemoteLauncher` que só encaminha) →
 * ponte (troca o adaptador do store, antes de qualquer agente) → HostManager → janela → `autoConnect`, sem esperar
 * por ele (e nunca no modo de verificação).
 */
export async function boot(deps: BootDeps): Promise<Booted> {
  const log = deps.log ?? (() => {});
  const paths = resolveAppPaths(deps.env, deps.homedir);
  const rooms = new RoomStore(paths.roomsFile);

  // O servidor pede o `remote` antes de a ponte existir; a ponte precisa do store que ele devolve.
  let bridge: RemoteBridge | null = null;
  const starting = () => new Error('O escritório ainda está iniciando.');
  const launcher: RemoteLauncher = {
    launch: (directoryPath, palette) => (bridge ? bridge.launch(directoryPath, palette) : Promise.reject(starting())),
    close: (officeAgentId) => (bridge ? bridge.close(officeAgentId) : Promise.reject(starting())),
    listDirectories: () => rooms.toDirectories(),
  };

  const office = await (deps.startOffice ?? startOfficeServer)({
    paths,
    staticDir: path.join(deps.distDir, 'office', 'webview'),
    distRoot: path.join(deps.distDir, 'office'),
    remote: launcher,
  });

  let hosts: HostManager | null = null;
  let bootedBridge: RemoteBridge;
  try {
    bootedBridge = (deps.createBridge ?? ((d) => new RemoteBridge(d)))({
      store: office.store,
      rooms,
      uiStateFile: paths.agentsUiFile,
      clientFor: (alias) => hosts?.clientFor(alias) ?? null,
      onAgentLaunched: (key, officeId) => deps.onAgentLaunched?.(key, officeId),
    });
    bridge = bootedBridge;
    hosts = (deps.createHosts ?? ((d) => new HostManager(d)))({
      paths,
      bridge: bootedBridge,
      rooms,
      bundle: readServiceBundle(path.join(deps.distDir, 'service')),
      cipher: deps.cipher,
      nodeExe: deps.nodeExe,
      runAsNode: deps.runAsNode,
    });
  } catch (error) {
    await office.close().catch((e: unknown) => log('falha ao fechar o escritório', e));
    throw error;
  }

  const manager = hosts;
  let closing: Promise<void> | null = null;
  const shutdown = (): Promise<void> => {
    closing ??= (async () => {
      try {
        await manager.shutdown();
      } catch (error) {
        log('falha ao desconectar os servidores', error);
      }
      try {
        await office.close();
      } catch (error) {
        log('falha ao fechar o escritório', error);
      }
    })();
    return closing;
  };

  const parts: BootParts = { paths, rooms, office, bridge: bootedBridge, hosts: manager };
  try {
    await deps.createUi(parts);
  } catch (error) {
    await shutdown();
    throw error;
  }

  let autoConnected: Promise<void> | null = null;
  if (!deps.smoke) {
    // A janela já está de pé; as conexões vêm depois, uma de cada vez (HostManager).
    autoConnected = manager.autoConnect().catch((error: unknown) => log('falha na conexão automática', error));
  }
  return { ...parts, shutdown, autoConnected };
}
