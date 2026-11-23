import type { ServiceClient } from '@escritorio-ia/connection';
import {
  parseClientMessage, type AgentSummary, type ClientRequest, type DirListing, type EventEnvelope, type SessionSummary,
} from '@escritorio-ia/protocol';
import type { Directory } from '../../../vendor/pixel-agents/core/src/messages.js';
import type * as Api from '../../../vendor/pixel-agents/webview-ui/src/escritorio/api.js';
import { IPC, type IpcResult } from '../shared/channels.js';
import type { HostView } from './hosts.js';
import type { MusicLibrary } from './myMusic.js';
import type { AgentKey } from './remoteBridge.js';
import { roomPath, type Room } from './rooms.js';

/** O que o IPC usa do HostManager. */
export interface HostsPort {
  list(): HostView[];
  connect(alias: string, password?: { value: string; remember: boolean }): Promise<void>;
  disconnect(alias: string): Promise<void>;
  clientFor(alias: string): ServiceClient | null;
  onChange(fn: (hosts: HostView[]) => void): () => void;
  onClient(fn: (alias: string, client: ServiceClient) => void): () => void;
}

export interface IpcDeps {
  hosts: HostsPort;
  rooms: { list(): Room[]; add(input: { hostAlias: string; path: string; name: string }): Room; remove(roomId: string): void };
  bridge: {
    keyOf(officeAgentId: number): AgentKey | null;
    summaryOf(key: AgentKey): AgentSummary | null;
    /** O chat do agente foi aberto ou deixado: o usuário viu até o último evento (resumo de ausência). */
    markSeen?(key: AgentKey): void;
    /** Novo agente na sala (`room://<id>`); o app abre o chat dele. */
    launch(directoryPath: string, palette: number | undefined): Promise<void>;
    /** Conversa antiga do servidor num agente novo da sala; o app abre o chat dele. */
    importSession(roomId: string, input: { sessionId: string; fork: boolean; title: string }): Promise<void>;
    /** Agentes abertos na sala. */
    openAgentsIn(roomId: string): number;
  };
  /** `office.store.broadcast`: uma mensagem para todas as páginas do escritório. */
  broadcast(message: Record<string, unknown>): void;
  /** Os Directories do escritório (as salas), para o `directoriesLoaded`. */
  directories(): Directory[];
  /** Para a janela (`webContents.send`). */
  send(channel: string, ...args: unknown[]): void;
  /** Todo envelope de todo agente (os avisos do Windows decidem se mostram algo). */
  onAgentEvent?(key: AgentKey, envelope: EventEnvelope, agentName: string): void;
  /** "Minhas músicas" (myMusic.ts); `chooseFolder` abre o seletor do Windows. */
  music: { library(): MusicLibrary; chooseFolder(): Promise<MusicLibrary> };
  log?(message: string, error?: unknown): void;
}

export interface Ipc {
  readonly invokeChannels: readonly string[];
  readonly sendChannels: readonly string[];
  /** `ipcMain.handle`: nunca rejeita; um erro volta como `{ ok: false }` com a mensagem original. */
  handle(channel: string, args: readonly unknown[]): Promise<IpcResult>;
  /** `ipcMain.on`: mensagens sem resposta; entrada malformada é ignorada. */
  receive(channel: string, args: readonly unknown[]): void;
  /** O chat visível (`chat.setFocused`). */
  focusedKey(): AgentKey | null;
  /** O resumo de ausência: vai para a página e fica até ela o dispensar (uma página nova também o recebe). */
  showAway(text: string): void;
  /** Uma página nova: sem assinaturas e sem chat em foco. */
  resetRenderer(): void;
  dispose(): void;
}

/** Entrada da página fora do formato: recusada antes de chegar ao HostManager, às salas ou ao serviço. */
class InputError extends Error {}

const MAX_ALIAS = 255;
const MAX_ID = 255;
const MAX_SESSION_ID = 200;
const MAX_SESSION_PAGE = 30;
const MAX_TITLES = 2000;
const MAX_PATH = 4096;
const MAX_NAME = 200;
const MAX_PASSWORD = 4096;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const DEFAULT_AGENT_NAME = 'Um agente';

/** Pedidos de um agente que o chat pode fazer (o `agentId` tem de ser o da chave). */
const AGENT_REQUESTS = new Set<ClientRequest['type']>([
  'agent.send', 'agent.interrupt', 'agent.setModel', 'agent.setMode', 'agent.setEffort', 'agent.rename', 'agent.respond',
  'agent.history',
]);
/** Pedidos do servidor, sem agente, que o chat também usa (a lista de modelos). */
const HOST_REQUESTS = new Set<ClientRequest['type']>(['host.info']);

const keyString = (hostAlias: string, agentId: string) => `${hostAlias}/${agentId}`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, what: string, max: number, opts: { allowEmpty?: boolean } = {}): string {
  if (typeof value !== 'string' || value.length > max || CONTROL_CHARS.test(value)
    || (!opts.allowEmpty && value.trim() === '')) {
    throw new InputError(`${what} inválido.`);
  }
  return value;
}

const aliasArg = (value: unknown) => text(value, 'Servidor', MAX_ALIAS).trim();

function passwordArg(value: unknown): { value: string; remember: boolean } | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value) || typeof value.value !== 'string' || typeof value.remember !== 'boolean'
    || value.value === '' || value.value.length > MAX_PASSWORD || /[\0\r\n]/.test(value.value)) {
    throw new InputError('Senha inválida.');
  }
  return { value: value.value, remember: value.remember };
}

function agentKeyArg(value: unknown): AgentKey {
  if (!isRecord(value)) throw new InputError('Agente inválido.');
  return {
    hostAlias: text(value.hostAlias, 'Agente', MAX_ALIAS),
    agentId: text(value.agentId, 'Agente', MAX_ID),
  };
}

function positiveInt(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new InputError(`${what} inválido.`);
  return value;
}

function requestArg(value: unknown): ClientRequest {
  // O mesmo esquema que o serviço aplica; campos a mais são descartados.
  const parsed = parseClientMessage({ type: 'request', id: 'ipc', request: value });
  if (!parsed.ok || parsed.value.type !== 'request') throw new InputError('Pedido inválido.');
  return parsed.value.request;
}

function toIpcError(error: unknown): { message: string; code?: string } {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? { message, code } : { message };
}

interface ClientLink { client: ServiceClient; unsubscribe: Array<() => void> }

/**
 * Os handlers da API `window.escritorio` sobre dependências injetadas (o `main.ts` só os registra no `ipcMain`).
 * Tudo o que vem da página é validado. Nenhuma senha ou token sai daqui para a página: só a senha de
 * `hosts.connect` entra.
 *
 * O chat segue as reconexões: o HostManager avisa cada cliente novo de um servidor (`onClient`, logo depois da
 * ponte), e as assinaturas da página continuam valendo no cliente novo; o anterior é descartado.
 */
export function createIpc(deps: IpcDeps): Ipc {
  const log = deps.log ?? (() => {});
  const links = new Map<string, ClientLink>();
  /** Assinaturas da página: id (do preload) → agente. */
  const subscriptions = new Map<number, { key: AgentKey; keyStr: string }>();
  /** Nome de cada agente, pelos welcomes e resumos (para os avisos). */
  const names = new Map<string, string>();
  let focused: AgentKey | null = null;
  let away: string | null = null;

  function knownHost(alias: string): boolean {
    return deps.hosts.list().some((host) => host.alias === alias);
  }

  function requireClient(alias: string): ServiceClient {
    const client = deps.hosts.clientFor(alias);
    if (client) return client;
    if (!knownHost(alias)) throw new Error(`Servidor desconhecido: ${alias}.`);
    throw new Error(`${alias}: servidor não conectado.`);
  }

  /** O RoomStore não avisa mudanças: a gaveta do escritório recebe a lista nova de salas. */
  function announceRooms(): void {
    deps.broadcast({ type: 'directoriesLoaded', directories: deps.directories() });
  }

  function addRoom(input: unknown): Room {
    if (!isRecord(input)) throw new InputError('Sala inválida.');
    const hostAlias = aliasArg(input.hostAlias);
    const roomPath = text(input.path, 'Pasta', MAX_PATH);
    const name = text(input.name, 'Nome', MAX_NAME, { allowEmpty: true });
    if (!knownHost(hostAlias)) throw new Error(`Servidor desconhecido: ${hostAlias}.`);
    const room = deps.rooms.add({ hostAlias, path: roomPath, name });
    announceRooms();
    return room;
  }

  function removeRoom(roomId: unknown): void {
    const id = text(roomId, 'Sala', MAX_ID);
    // Sem o servidor conectado, os agentes dele não chegaram (welcome): a contagem abaixo não vale.
    const room = deps.rooms.list().find((r) => r.roomId === id);
    if (room && !deps.hosts.clientFor(room.hostAlias)) throw new Error('Conecte o servidor antes de remover a sala.');
    if (deps.bridge.openAgentsIn(id) > 0) throw new Error('A sala tem agentes abertos: feche-os antes de remover.');
    deps.rooms.remove(id);
    announceRooms();
  }

  /** A sala tem de existir: nada do que a página pede vale para outra coisa que não uma sala do app. */
  function roomArg(roomId: unknown): Room {
    const id = text(roomId, 'Sala', MAX_ID);
    const room = deps.rooms.list().find((r) => r.roomId === id);
    if (!room) throw new Error('Sala não encontrada.');
    return room;
  }

  function agentCounts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const room of deps.rooms.list()) out[room.roomId] = deps.bridge.openAgentsIn(room.roomId);
    return out;
  }

  /** Os títulos listados por sala: o agente importado leva o título da conversa sem a página o repetir. */
  const titles = new Map<string, string>();
  const titleKey = (roomId: string, sessionId: string) => JSON.stringify([roomId, sessionId]);

  async function listSessions(roomId: unknown, offset: unknown, limit: unknown) {
    const room = roomArg(roomId);
    const off = positiveInt(offset, 'Posição');
    const lim = positiveInt(limit, 'Quantidade');
    if (lim < 1 || lim > MAX_SESSION_PAGE) throw new InputError('Quantidade inválida.');
    const page = await requireClient(room.hostAlias).request<{ sessions: SessionSummary[]; hasMore: boolean }>({
      type: 'sessions.list', dir: room.path, offset: off, limit: lim,
    });
    for (const s of page.sessions) {
      if (titles.size >= MAX_TITLES) titles.delete(titles.keys().next().value as string);
      titles.set(titleKey(room.roomId, s.sessionId), s.title);
    }
    return page;
  }

  async function importSession(roomId: unknown, sessionId: unknown, fork: unknown): Promise<void> {
    const room = roomArg(roomId);
    const sid = text(sessionId, 'Conversa', MAX_SESSION_ID);
    if (typeof fork !== 'boolean') throw new InputError('Conversa inválida.');
    await deps.bridge.importSession(room.roomId, { sessionId: sid, fork, title: titles.get(titleKey(room.roomId, sid)) ?? '' });
  }

  function listDirs(alias: unknown, dir: unknown): Promise<DirListing> {
    const hostAlias = aliasArg(alias);
    const dirPath = text(dir, 'Pasta', MAX_PATH);
    return requireClient(hostAlias).request<DirListing>({ type: 'fs.listDirs', path: dirPath });
  }

  function chatRequest(keyValue: unknown, requestValue: unknown): Promise<unknown> {
    const key = agentKeyArg(keyValue);
    const request = requestArg(requestValue);
    if (!AGENT_REQUESTS.has(request.type) && !HOST_REQUESTS.has(request.type)) {
      throw new InputError(`Pedido não permitido pelo chat: ${request.type}.`);
    }
    if ('agentId' in request && request.agentId !== key.agentId) throw new InputError('O pedido não é deste agente.');
    return requireClient(key.hostAlias).request(request);
  }

  const invoke = new Map<string, (args: readonly unknown[]) => unknown>([
    [IPC.hostsList, () => deps.hosts.list()],
    [IPC.hostsConnect, ([alias, password]) => {
      const hostAlias = aliasArg(alias);
      return deps.hosts.connect(hostAlias, passwordArg(password));
    }],
    [IPC.hostsDisconnect, ([alias]) => deps.hosts.disconnect(aliasArg(alias))],
    [IPC.roomsList, () => deps.rooms.list()],
    [IPC.roomsAdd, ([input]) => addRoom(input)],
    [IPC.roomsRemove, ([roomId]) => removeRoom(roomId)],
    [IPC.roomsListDirs, ([alias, dir]) => listDirs(alias, dir)],
    [IPC.roomsLaunch, ([roomId]) => deps.bridge.launch(roomPath(roomArg(roomId).roomId), undefined)],
    [IPC.roomsListSessions, ([roomId, offset, limit]) => listSessions(roomId, offset, limit)],
    [IPC.roomsImportSession, ([roomId, sessionId, fork]) => importSession(roomId, sessionId, fork)],
    [IPC.roomsAgentCounts, () => agentCounts()],
    [IPC.chatKeyOf, ([id]) => deps.bridge.keyOf(positiveInt(id, 'Agente'))],
    [IPC.chatSummaryOf, ([key]) => deps.bridge.summaryOf(agentKeyArg(key))],
    [IPC.chatRequest, ([key, request]) => chatRequest(key, request)],
    [IPC.awayGet, () => away],
    [IPC.musicGet, () => deps.music.library()],
    // Os argumentos da página são ignorados: a pasta vem só do seletor do Windows.
    [IPC.musicChooseFolder, () => deps.music.chooseFolder()],
  ]);

  function resetRenderer(): void {
    subscriptions.clear();
    focused = null;
  }

  const listeners = new Map<string, (args: readonly unknown[]) => void>([
    [IPC.rendererReady, () => resetRenderer()],
    [IPC.chatSubscribe, ([id, key]) => {
      const subId = positiveInt(id, 'Assinatura');
      if (subId === 0) throw new InputError('Assinatura inválida.');
      const agent = agentKeyArg(key);
      subscriptions.set(subId, { key: agent, keyStr: keyString(agent.hostAlias, agent.agentId) });
    }],
    [IPC.chatUnsubscribe, ([id]) => {
      subscriptions.delete(positiveInt(id, 'Assinatura'));
    }],
    [IPC.chatSetFocused, ([key]) => {
      const next = key === null ? null : agentKeyArg(key);
      const previous = focused;
      focused = next;
      // Visto: o chat deixado (o que chegou enquanto ele estava aberto) e o aberto.
      if (previous) deps.bridge.markSeen?.(previous);
      if (next) deps.bridge.markSeen?.(next);
    }],
    [IPC.awayDismiss, () => {
      away = null;
    }],
  ]);

  // ── Serviço → página ──────────────────────────────────────────────

  function onEnvelope(hostAlias: string, envelope: EventEnvelope): void {
    if (!envelope || typeof envelope.agentId !== 'string') return;
    const keyStr = keyString(hostAlias, envelope.agentId);
    for (const [id, sub] of subscriptions) {
      if (sub.keyStr === keyStr) deps.send(IPC.chatEvent, id, envelope);
    }
    deps.onAgentEvent?.({ hostAlias, agentId: envelope.agentId }, envelope, names.get(keyStr) ?? DEFAULT_AGENT_NAME);
  }

  function onSummary(hostAlias: string, summary: AgentSummary): void {
    if (!summary || typeof summary.agentId !== 'string') return;
    if (typeof summary.name === 'string' && summary.name !== '') names.set(keyString(hostAlias, summary.agentId), summary.name);
    deps.send(IPC.chatAgent, { hostAlias, agentId: summary.agentId }, summary);
  }

  function guard(what: string, fn: () => void): void {
    try {
      fn();
    } catch (error) {
      // O ServiceClient engole exceções dos ouvintes: registrar para não sumir em silêncio.
      log(`ipc: falha ao repassar ${what}`, error);
    }
  }

  function detach(alias: string): void {
    const link = links.get(alias);
    if (!link) return;
    links.delete(alias);
    for (const unsubscribe of link.unsubscribe.splice(0)) unsubscribe();
  }

  function attach(alias: string, client: ServiceClient): void {
    detach(alias);
    const live = () => links.get(alias)?.client === client;
    const link: ClientLink = { client, unsubscribe: [] };
    links.set(alias, link);
    link.unsubscribe.push(
      client.on('event', (envelope) => {
        if (live()) guard('evento', () => onEnvelope(alias, envelope));
      }),
      client.on('agent', (summary) => {
        if (live()) guard('resumo', () => onSummary(alias, summary));
      }),
      client.on('welcome', (agents) => {
        if (live()) guard('welcome', () => { for (const summary of agents) onSummary(alias, summary); });
      }),
      client.on('resync', (agentId) => {
        if (live()) guard('resync', () => deps.send(IPC.chatResync, { hostAlias: alias, agentId }));
      }),
    );
  }

  const offClient = deps.hosts.onClient((alias, client) => attach(alias, client));
  const offChange = deps.hosts.onChange((hosts) => deps.send(IPC.hostsChanged, hosts));

  return {
    invokeChannels: [...invoke.keys()],
    sendChannels: [...listeners.keys()],
    async handle(channel, args) {
      const fn = invoke.get(channel);
      if (!fn) return { ok: false, error: { message: 'Canal desconhecido.' } };
      try {
        return { ok: true, value: await fn(args) };
      } catch (error) {
        return { ok: false, error: toIpcError(error) };
      }
    },
    receive(channel, args) {
      const fn = listeners.get(channel);
      if (!fn) return;
      try {
        fn(args);
      } catch (error) {
        if (!(error instanceof InputError)) log(`ipc: falha em ${channel}`, error);
      }
    },
    focusedKey: () => (focused ? { ...focused } : null),
    showAway(text) {
      away = text;
      deps.send(IPC.awayChanged, text);
    },
    resetRenderer,
    dispose() {
      offClient();
      offChange();
      for (const alias of [...links.keys()]) detach(alias);
      subscriptions.clear();
      names.clear();
    },
  };
}

// Os tipos da página (`api.ts`) são os mesmos do processo principal.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Check<T extends true> = T;
export type ApiTypesMatch = [
  Check<Same<Api.HostView, HostView>>,
  Check<Same<Api.Room, Room>>,
  Check<Same<Api.AgentKey, AgentKey>>,
  Check<Same<Api.MusicLibrary, MusicLibrary>>,
];
