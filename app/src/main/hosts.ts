import * as fs from 'node:fs';

import {
  createSshExec, HostConnection, installAskpass, listSshHosts, PasswordVault,
  type Cipher, type HostStatus, type ServiceBundle, type ServiceClient, type SshExec,
} from '@escritorio-ia/connection';
import type { AppPaths } from './paths.js';
import type { RemoteBridge } from './remoteBridge.js';
import { writeJsonAtomic, type RoomStore } from './rooms.js';

/** O servidor como a interface o vê. Nunca traz senha: só se há uma lembrada. */
export interface HostView {
  alias: string;
  hostName: string | null;
  user: string | null;
  status: HostStatus;
  /** Tem pelo menos uma sala. */
  inUse: boolean;
  rememberedPassword: boolean;
}

export interface HostManagerDeps {
  paths: AppPaths;
  bridge: RemoteBridge;
  rooms: RoomStore;
  bundle: ServiceBundle;
  cipher: Cipher;
  /** O Node (no Electron, `process.execPath`) que roda o auxiliar de senha. */
  nodeExe: string;
  runAsNode: boolean;
  createConnection?: (host: string) => HostConnection;
}

const SSH_EXE = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe';
const IDLE_STATUS: HostStatus = { state: 'idle', message: null, deferredUpdate: false, serviceVersion: null };

/**
 * Decide quando e como o app entra nos servidores do usuário, que são compartilhados: logins que falham podem
 * levar o IP dele a ser banido. Por isso nunca há dois logins ao mesmo tempo (autoConnect é em fila) nem nova
 * tentativa com senha recusada (isso é do HostConnection, que só recebe senha pelo `connect`).
 */
export class HostManager {
  private readonly paths: AppPaths;
  private readonly bridge: RemoteBridge;
  private readonly rooms: RoomStore;
  private readonly vault: PasswordVault;
  private readonly bundle: ServiceBundle;
  private readonly makeConnection: (host: string) => HostConnection;
  /**
   * Uma conexão por alias, criada sob demanda. Uma sala cujo servidor sumiu do `~/.ssh/config` mantém a conexão
   * (se existir): ela não aparece em `list()`, mas `shutdown()` ainda a desconecta.
   */
  private readonly connections = new Map<string, HostConnection>();
  /** Servidores que estavam conectados e ainda não avisaram a queda à ponte. */
  private readonly online = new Set<string>();
  private readonly needsPassword: Set<string>;
  private readonly listeners = new Set<(hosts: HostView[]) => void>();
  private readonly unsubscribers: Array<() => void> = [];

  constructor(deps: HostManagerDeps) {
    if (deps.nodeExe.trim() === '') {
      // Vazio, o auxiliar rodaria "" e a senha certa seria descartada como "recusada".
      throw new Error('nodeExe vazio: informe o Node (process.execPath) que roda o auxiliar de senha.');
    }
    this.paths = deps.paths;
    this.bridge = deps.bridge;
    this.rooms = deps.rooms;
    this.bundle = deps.bundle;
    this.vault = new PasswordVault({ file: deps.paths.passwordsFile, cipher: deps.cipher });
    this.needsPassword = readNeedsPassword(deps.paths.hostsFile);
    const askpassCmd = installAskpass({ dir: deps.paths.askpassDir, runAsNode: deps.runAsNode });
    const exec: SshExec = createSshExec({
      sshExe: SSH_EXE, knownHostsFile: deps.paths.knownHostsFile, askpassCmd, askpassNodeExe: deps.nodeExe,
    });
    this.makeConnection = deps.createConnection
      ?? ((host) => new HostConnection({ host, exec, vault: this.vault, bundle: this.bundle }));
  }

  list(): HostView[] {
    const withRooms = new Set(this.rooms.list().map((room) => room.hostAlias));
    return listSshHosts(this.paths.sshConfigFile).map((entry) => ({
      alias: entry.alias,
      hostName: entry.hostName,
      user: entry.user,
      status: this.connections.get(entry.alias)?.status ?? { ...IDLE_STATUS },
      inUse: withRooms.has(entry.alias),
      rememberedPassword: this.vault.isRemembered(entry.alias),
    }));
  }

  async connect(alias: string, password?: { value: string; remember: boolean }): Promise<void> {
    this.requireKnown(alias);
    await this.connectionFor(alias).connect(password);
  }

  async disconnect(alias: string): Promise<void> {
    await this.connections.get(alias)?.disconnect();
  }

  /**
   * Conecta, um de cada vez, os servidores que têm sala e ou têm senha lembrada ou nunca pediram senha (chave).
   * Servidor marcado como "precisa de senha" sem senha lembrada fica parado: a interface pede ao clicar.
   */
  async autoConnect(): Promise<void> {
    const withRooms = new Set(this.rooms.list().map((room) => room.hostAlias));
    for (const host of this.list()) {
      if (!withRooms.has(host.alias)) continue;
      if (!host.rememberedPassword && this.needsPassword.has(host.alias)) continue;
      await this.connectionFor(host.alias).connect();
    }
  }

  clientFor(alias: string): ServiceClient | null {
    return this.connections.get(alias)?.client ?? null;
  }

  onChange(fn: (hosts: HostView[]) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** Desconecta todos e espera cada um: nenhum ssh.exe de túnel sobrevive ao app. */
  async shutdown(): Promise<void> {
    await Promise.allSettled([...this.connections.values()].map((connection) => connection.disconnect()));
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe();
    this.listeners.clear();
  }

  private requireKnown(alias: string): void {
    if (!listSshHosts(this.paths.sshConfigFile).some((entry) => entry.alias === alias)) {
      throw new Error(`Servidor "${alias}" não encontrado no ~/.ssh/config.`);
    }
  }

  private connectionFor(alias: string): HostConnection {
    let connection = this.connections.get(alias);
    if (connection) return connection;
    connection = this.makeConnection(alias);
    this.connections.set(alias, connection);
    this.unsubscribers.push(
      connection.onClient((client) => this.bridge.attachHost(alias, client)),
      connection.onStatus((status) => this.onStatus(alias, status)),
    );
    return connection;
  }

  private onStatus(alias: string, status: HostStatus): void {
    if (status.state === 'connected') {
      this.online.add(alias);
      this.setNeedsPassword(alias, false);
    } else {
      if (this.online.delete(alias)) this.bridge.hostOffline(alias); // uma vez por transição
      if (status.state === 'needs_password') this.setNeedsPassword(alias, true);
    }
    this.emit();
  }

  private setNeedsPassword(alias: string, needed: boolean): void {
    if (this.needsPassword.has(alias) === needed) return;
    if (needed) this.needsPassword.add(alias);
    else this.needsPassword.delete(alias);
    try {
      const file: Record<string, { needsPassword: true }> = {};
      for (const name of this.needsPassword) file[name] = { needsPassword: true };
      writeJsonAtomic(this.paths.hostsFile, file);
    } catch {
      /* a memória vale nesta execução; um disco com erro não derruba a conexão */
    }
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const hosts = this.list();
    for (const fn of [...this.listeners]) {
      try {
        fn(hosts);
      } catch {
        /* um ouvinte com defeito não atrapalha os outros nem a conexão */
      }
    }
  }
}

function readNeedsPassword(file: string): Set<string> {
  const result = new Set<string>();
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return result;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return result;
  for (const [alias, value] of Object.entries(parsed)) {
    if ((value as { needsPassword?: unknown } | null)?.needsPassword === true) result.add(alias);
  }
  return result;
}
