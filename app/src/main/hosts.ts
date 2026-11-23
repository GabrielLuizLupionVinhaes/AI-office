import * as fs from 'node:fs';

import {
  createSshExec, HostConnection, installAskpass, listSshHosts, PasswordVault,
  type Cipher, type HostState, type HostStatus, type ServiceBundle, type ServiceClient, type SshExec,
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
  /** Já entrou só com a chave SSH (sem senha conhecida): conectar não precisa pedir senha. */
  keyAuth: boolean;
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

/**
 * O que `hosts.json` guarda de cada servidor: pede senha, terminou num estado que só o usuário resolve, ou já entrou
 * só com a chave. Um servidor sem marca nenhuma é desconhecido: nada tenta entrar nele sozinho.
 */
interface HostMarks { needsPassword?: true; blocked?: string; keyAuth?: true }
/** Uma mudança de marcas: `undefined` apaga a marca. */
type MarksPatch = { [K in keyof HostMarks]?: HostMarks[K] | undefined };
/** Estados em que uma nova tentativa automática só repetiria a falha. */
const BLOCKING: readonly HostState[] = ['error', 'auth_required', 'host_key_changed', 'unsupported'];

const SSH_EXE = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe';
const IDLE_STATUS: HostStatus = { state: 'idle', message: null, deferredUpdate: false, serviceVersion: null };
/** A mesma mensagem do HostConnection para um servidor que pede senha. */
const NEEDS_PASSWORD_STATUS: HostStatus = {
  state: 'needs_password', message: 'Digite a senha do servidor.', deferredUpdate: false, serviceVersion: null,
};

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
  /**
   * Servidores cujo cliente a ponte já assinou (`onClient`) ou que chegaram a `connected`, e que ainda não avisaram
   * a queda: o welcome pode ter animado os agentes antes mesmo do `connected`.
   */
  private readonly online = new Set<string>();
  /** `hosts.json`: o que cada servidor já mostrou, para o próximo início não repetir um login que vai falhar. */
  private readonly marks: Map<string, HostMarks>;
  private closed = false;
  private autoConnecting: Promise<void> | null = null;
  private readonly listeners = new Set<(hosts: HostView[]) => void>();
  private readonly clientListeners = new Set<(alias: string, client: ServiceClient) => void>();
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
    this.marks = readMarks(deps.paths.hostsFile);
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
      status: this.statusOf(entry.alias),
      inUse: withRooms.has(entry.alias),
      rememberedPassword: this.vault.isRemembered(entry.alias),
      keyAuth: this.marks.get(entry.alias)?.keyAuth === true,
    }));
  }

  /**
   * Sem senha, um servidor que pede senha e não tem uma conhecida fica como está: a tentativa só com a chave
   * (`PasswordAuthentication=no`) falharia de novo no servidor compartilhado. A interface pede a senha.
   */
  async connect(alias: string, password?: { value: string; remember: boolean }): Promise<void> {
    this.requireOpen();
    this.requireKnown(alias);
    if (!password && this.waitsForPassword(alias)) {
      this.emit(); // a tela recebe de novo o `needs_password` e abre o diálogo
      return;
    }
    this.updateMarks(alias, { blocked: undefined }); // o usuário agiu: vale tentar de novo
    await this.connectionFor(alias).connect(password);
  }

  async disconnect(alias: string): Promise<void> {
    await this.connections.get(alias)?.disconnect();
  }

  /**
   * Conecta, um de cada vez, os servidores que têm sala e ou têm senha lembrada ou já entraram só com a chave.
   * Os outros ficam parados até o clique: um servidor desconhecido não recebe uma tentativa só com a chave (o
   * servidor é compartilhado), e um que pede senha sem senha lembrada espera o usuário digitá-la.
   */
  autoConnect(): Promise<void> {
    // Chamadas sobrepostas dividem a mesma fila: nunca dois logins em paralelo.
    this.autoConnecting ??= this.runAutoConnect().finally(() => {
      this.autoConnecting = null;
    });
    return this.autoConnecting;
  }

  private async runAutoConnect(): Promise<void> {
    const withRooms = new Set(this.rooms.list().map((room) => room.hostAlias));
    for (const host of this.list()) {
      if (this.closed) return;
      if (!withRooms.has(host.alias)) continue;
      const marks = this.marks.get(host.alias);
      if (marks?.blocked) continue; // terminou em erro, senha recusada etc.: só o usuário tenta de novo
      // A senha que a tentativa vai usar, não a entrada do arquivo: uma senha lembrada que não abre (arquivo de outro
      // PC, chave do Windows trocada) faria a tentativa sair só com a chave num servidor que pede senha.
      if (this.vault.get(host.alias) === null && !host.keyAuth) continue;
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

  /**
   * Cada cliente novo de um servidor (conexão e reconexão), logo depois de a ponte assiná-lo e antes do
   * `connect()` dele: quem assinar aqui vê o welcome e os eventos reenviados (o chat segue as reconexões).
   */
  onClient(fn: (alias: string, client: ServiceClient) => void): () => void {
    this.clientListeners.add(fn);
    return () => {
      this.clientListeners.delete(fn);
    };
  }

  /** Desconecta todos e espera cada um: nenhum ssh.exe de túnel sobrevive ao app. */
  async shutdown(): Promise<void> {
    this.closed = true;
    await Promise.allSettled([...this.connections.values()].map((connection) => connection.disconnect()));
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe();
    this.listeners.clear();
    this.clientListeners.clear();
  }

  /**
   * O estado da conexão; parado, um servidor marcado como "precisa de senha" e sem senha conhecida aparece como
   * `needs_password`: o clique no chip abre o diálogo em vez de uma tentativa só com a chave, que falharia.
   */
  private statusOf(alias: string): HostStatus {
    const status = this.connections.get(alias)?.status;
    if (status && status.state !== 'idle') return status;
    if (this.waitsForPassword(alias)) return { ...NEEDS_PASSWORD_STATUS };
    return status ?? { ...IDLE_STATUS };
  }

  /** Parado, já pediu senha e não há uma conhecida (lembrada ou digitada nesta execução). */
  private waitsForPassword(alias: string): boolean {
    const state = this.connections.get(alias)?.status.state ?? 'idle';
    return state === 'idle' && this.marks.get(alias)?.needsPassword === true && this.vault.get(alias) === null;
  }

  private requireOpen(): void {
    if (this.closed) throw new Error('O app está encerrando: não é possível conectar.');
  }

  private requireKnown(alias: string): void {
    if (!listSshHosts(this.paths.sshConfigFile).some((entry) => entry.alias === alias)) {
      throw new Error(`Servidor "${alias}" não encontrado no ~/.ssh/config.`);
    }
  }

  private connectionFor(alias: string): HostConnection {
    this.requireOpen();
    let connection = this.connections.get(alias);
    if (connection) return connection;
    connection = this.makeConnection(alias);
    this.connections.set(alias, connection);
    this.unsubscribers.push(
      connection.onClient((client) => {
        this.bridge.attachHost(alias, client);
        this.online.add(alias); // o welcome deste cliente pode chegar antes do `connected`
        this.emitClient(alias, client);
      }),
      connection.onStatus((status) => this.onStatus(alias, status)),
    );
    return connection;
  }

  private emitClient(alias: string, client: ServiceClient): void {
    for (const fn of [...this.clientListeners]) {
      try {
        fn(alias, client);
      } catch {
        /* um ouvinte com defeito não impede a conexão nem os outros */
      }
    }
  }

  private onStatus(alias: string, status: HostStatus): void {
    const { state } = status;
    if (state === 'connected') {
      this.online.add(alias);
      // Só um login por chave (sem senha conhecida) mostra que a senha deixou de ser necessária.
      const byKey = this.vault.get(alias) === null;
      this.updateMarks(alias, byKey ? { blocked: undefined, needsPassword: undefined, keyAuth: true } : { blocked: undefined });
    } else {
      // Uma vez por episódio: saiu de `connected`, ou a tentativa com cliente assinado terminou sem chegar lá.
      if (this.online.delete(alias)) this.bridge.hostOffline(alias);
      const patch: MarksPatch = {};
      if (state === 'needs_password' || state === 'auth_required') {
        patch.needsPassword = true;
        patch.keyAuth = undefined;
      }
      if (BLOCKING.includes(state)) patch.blocked = state;
      this.updateMarks(alias, patch);
    }
    this.emit();
  }

  /** Aplica as marcas (`undefined` apaga) e grava o `hosts.json` só se algo mudou. */
  private updateMarks(alias: string, patch: MarksPatch): void {
    const current = this.marks.get(alias) ?? {};
    const next: HostMarks = { ...current };
    let changed = false;
    for (const key of Object.keys(patch) as Array<keyof HostMarks>) {
      const value = patch[key];
      if (current[key] === value) continue;
      changed = true;
      if (value === undefined) delete next[key];
      else Object.assign(next, { [key]: value });
    }
    if (!changed) return;
    if (next.needsPassword || next.blocked || next.keyAuth) this.marks.set(alias, next);
    else this.marks.delete(alias);
    try {
      writeJsonAtomic(this.paths.hostsFile, Object.fromEntries(this.marks));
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

function readMarks(file: string): Map<string, HostMarks> {
  const result = new Map<string, HostMarks>();
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return result;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return result;
  for (const [alias, value] of Object.entries(parsed)) {
    const v = (value ?? {}) as { needsPassword?: unknown; blocked?: unknown; keyAuth?: unknown };
    const marks: HostMarks = {};
    if (v.needsPassword === true) marks.needsPassword = true;
    if (typeof v.blocked === 'string' && v.blocked !== '') marks.blocked = v.blocked;
    // Pedir senha vence: as duas juntas só vêm de um arquivo editado à mão.
    if (v.keyAuth === true && !marks.needsPassword) marks.keyAuth = true;
    if (marks.needsPassword || marks.blocked || marks.keyAuth) result.set(alias, marks);
  }
  return result;
}
