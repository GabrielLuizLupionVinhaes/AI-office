import { beforeEach, describe, expect, it } from 'vitest';

import type { HostStatus, ServiceClient } from '@escritorio-ia/connection';
import type { AgentSummary, ClientRequest, EventEnvelope } from '@escritorio-ia/protocol';
import type { HostView } from '../src/main/hosts.js';
import { createIpc, type IpcDeps } from '../src/main/ipc.js';
import type { AgentKey } from '../src/main/remoteBridge.js';
import type { Room } from '../src/main/rooms.js';
import { IPC } from '../src/shared/channels.js';

const connected: HostStatus = { state: 'connected', message: null, deferredUpdate: false, serviceVersion: '1.0.0' };
const idle: HostStatus = { state: 'idle', message: null, deferredUpdate: false, serviceVersion: null };

/** Stands in for a ServiceClient: records requests and lets the test emit service events. */
class FakeClient {
  readonly requests: ClientRequest[] = [];
  result: unknown = { ok: true };
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  on(name: string, fn: (...args: unknown[]) => void): () => void {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    set.add(fn);
    return () => { set.delete(fn); };
  }
  emit(name: string, ...args: unknown[]): void {
    for (const fn of [...(this.listeners.get(name) ?? [])]) fn(...args);
  }
  listenerCount(): number {
    return [...this.listeners.values()].reduce((n, set) => n + set.size, 0);
  }
  async request<T>(request: ClientRequest): Promise<T> {
    this.requests.push(request);
    return this.result as T;
  }
}

function hostView(alias: string, status: HostStatus): HostView {
  return { alias, hostName: `${alias}.example`, user: 'dev', status, inUse: false, rememberedPassword: false, keyAuth: false };
}

function envelope(agentId: string, seq: number, event: EventEnvelope['event'] = { type: 'state', state: 'working' }): EventEnvelope {
  return { agentId, seq, at: 1000 + seq, event };
}

function summary(agentId: string, name: string): AgentSummary {
  return {
    agentId, name, cwd: '/srv/api', sessionId: null, model: 'default', permissionMode: 'default', state: 'idle',
    pending: [], createdAt: '2026-11-23T00:00:00.000Z', lastActivityAt: '2026-11-23T00:00:00.000Z', lastSeq: 0,
  };
}

describe('ipc', () => {
  let clients: Map<string, FakeClient>;
  let hosts: HostView[];
  let clientListeners: Array<(alias: string, client: ServiceClient) => void>;
  let changeListeners: Array<(hosts: HostView[]) => void>;
  let connectCalls: Array<[string, unknown]>;
  let disconnectCalls: string[];
  let rooms: Room[];
  let broadcasts: Array<Record<string, unknown>>;
  let sent: unknown[][];
  let agentEvents: Array<[AgentKey, EventEnvelope, string]>;
  let keys: Map<number, AgentKey>;
  let summaries: Map<string, AgentSummary>;
  let launched: string[];
  let imported: Array<[string, { sessionId: string; fork: boolean; title: string }]>;
  let openAgents: Map<string, number>;

  const musicLibrary = { folder: null, tracks: [{ id: 0, title: 'Tema' }], error: null };
  let musicChooseCalls = 0;

  function deps(): IpcDeps {
    return {
      hosts: {
        list: () => hosts.map((h) => ({ ...h })),
        connect: async (alias, password) => { connectCalls.push([alias, password]); },
        disconnect: async (alias) => { disconnectCalls.push(alias); },
        clientFor: (alias) => (clients.get(alias) as unknown as ServiceClient | undefined) ?? null,
        onChange: (fn) => { changeListeners.push(fn); return () => {}; },
        onClient: (fn) => { clientListeners.push(fn); return () => {}; },
      },
      rooms: {
        list: () => rooms.map((r) => ({ ...r })),
        add: (input) => {
          const room = { roomId: `r${rooms.length + 1}`, ...input };
          rooms.push(room);
          return { ...room };
        },
        remove: (roomId) => { rooms = rooms.filter((r) => r.roomId !== roomId); },
      },
      bridge: {
        keyOf: (id) => keys.get(id) ?? null,
        summaryOf: (key) => summaries.get(`${key.hostAlias}/${key.agentId}`) ?? null,
        launch: async (directoryPath) => { launched.push(directoryPath); },
        importSession: async (roomId, input) => { imported.push([roomId, input]); },
        openAgentsIn: (roomId) => openAgents.get(roomId) ?? 0,
      },
      broadcast: (message) => { broadcasts.push(message); },
      directories: () => rooms.map((r) => ({ name: r.name, path: `room://${r.roomId}`, source: 'host' as const })),
      send: (channel, ...args) => { sent.push([channel, ...args]); },
      onAgentEvent: (key, env, name) => { agentEvents.push([key, env, name]); },
      music: {
        library: () => ({ ...musicLibrary }),
        chooseFolder: async () => {
          musicChooseCalls++;
          return { ...musicLibrary, folder: 'C:\Músicas' };
        },
      },
    };
  }

  /** The HostManager announcing a new client of a host (each connection and reconnection). */
  function attach(alias: string): FakeClient {
    const client = new FakeClient();
    clients.set(alias, client);
    for (const fn of clientListeners) fn(alias, client as unknown as ServiceClient);
    return client;
  }

  beforeEach(() => {
    clients = new Map();
    hosts = [hostView('vps-a', connected), hostView('vps-b', connected), hostView('vps-c', idle)];
    clientListeners = [];
    changeListeners = [];
    connectCalls = [];
    disconnectCalls = [];
    rooms = [];
    broadcasts = [];
    sent = [];
    agentEvents = [];
    keys = new Map();
    summaries = new Map();
    launched = [];
    imported = [];
    openAgents = new Map();
    musicChooseCalls = 0;
  });

  it('ipc routes chat requests to the host client and rejects unknown hosts', async () => {
    const ipc = createIpc(deps());
    const a = attach('vps-a');
    const b = attach('vps-b');
    a.result = { events: [], hasMore: false };

    const send: ClientRequest = { type: 'agent.send', agentId: 'ag-1', text: 'oi' };
    expect(await ipc.handle(IPC.chatRequest, [{ hostAlias: 'vps-a', agentId: 'ag-1' }, send]))
      .toEqual({ ok: true, value: { events: [], hasMore: false } });
    expect(a.requests).toEqual([send]);
    expect(b.requests).toEqual([]);

    // The same agent id on another server goes to that server's client.
    const history: ClientRequest = { type: 'agent.history', agentId: 'ag-1', beforeSeq: null, limit: 200 };
    expect((await ipc.handle(IPC.chatRequest, [{ hostAlias: 'vps-b', agentId: 'ag-1' }, history])).ok).toBe(true);
    expect(b.requests).toEqual([history]);

    // Renaming the chat's own agent goes through too.
    const rename: ClientRequest = { type: 'agent.rename', agentId: 'ag-1', name: 'Campanhas' };
    expect((await ipc.handle(IPC.chatRequest, [{ hostAlias: 'vps-a', agentId: 'ag-1' }, rename])).ok).toBe(true);
    expect(a.requests.at(-1)).toEqual(rename);

    // The effort of the chat's own agent goes through like the model and the mode.
    const effort: ClientRequest = { type: 'agent.setEffort', agentId: 'ag-1', effort: 'high' };
    expect((await ipc.handle(IPC.chatRequest, [{ hostAlias: 'vps-a', agentId: 'ag-1' }, effort])).ok).toBe(true);
    expect(a.requests.at(-1)).toEqual(effort);

    // host.info has no agentId: the chat needs it for the model list.
    expect((await ipc.handle(IPC.chatRequest, [{ hostAlias: 'vps-a', agentId: 'ag-1' }, { type: 'host.info' }])).ok)
      .toBe(true);
    expect(a.requests.at(-1)).toEqual({ type: 'host.info' });

    // Unknown server: not in the ssh config and no client.
    const unknown = await ipc.handle(IPC.chatRequest, [{ hostAlias: 'nope', agentId: 'ag-1' }, send]);
    expect(unknown).toEqual({ ok: false, error: { message: 'Servidor desconhecido: nope.' } });
    // Known server without a connected client.
    const offline = await ipc.handle(IPC.chatRequest, [{ hostAlias: 'vps-c', agentId: 'ag-1' }, send]);
    expect(offline).toEqual({ ok: false, error: { message: 'vps-c: servidor não conectado.' } });

    // A service error keeps its code.
    a.request = async () => { throw Object.assign(new Error('Agente ocupado.'), { code: 'invalid_state' }); };
    expect(await ipc.handle(IPC.chatRequest, [{ hostAlias: 'vps-a', agentId: 'ag-1' }, send]))
      .toEqual({ ok: false, error: { message: 'Agente ocupado.', code: 'invalid_state' } });
  });

  it('chat.request refuses an agentId that does not match the key', async () => {
    const ipc = createIpc(deps());
    const a = attach('vps-a');
    const key = { hostAlias: 'vps-a', agentId: 'ag-1' };

    const other = await ipc.handle(IPC.chatRequest, [key, { type: 'agent.send', agentId: 'ag-2', text: 'oi' }]);
    expect(other).toEqual({ ok: false, error: { message: 'O pedido não é deste agente.' } });
    const respond = await ipc.handle(IPC.chatRequest, [key, {
      type: 'agent.respond', agentId: 'ag-2', requestId: 'q1', decision: { kind: 'allow', scope: 'once' },
    }]);
    expect(respond.ok).toBe(false);

    // Creating, listing or closing agents is not the chat's job (the office and the rooms API do it).
    for (const request of [
      { type: 'agent.create', name: 'x', cwd: '/srv', model: 'default', permissionMode: 'default' },
      { type: 'agent.list' },
      { type: 'agent.close', agentId: 'ag-1' },
      { type: 'fs.listDirs', path: '/' },
    ]) {
      const result = await ipc.handle(IPC.chatRequest, [key, request]);
      expect(result).toEqual({ ok: false, error: { message: `Pedido não permitido pelo chat: ${request.type}.` } });
    }
    expect(a.requests).toEqual([]);
  });

  it('subscribe forwards only the envelopes of that agent', () => {
    const ipc = createIpc(deps());
    const a1 = attach('vps-a');
    const b = attach('vps-b');
    ipc.receive(IPC.chatSubscribe, [1, { hostAlias: 'vps-a', agentId: 'ag-1' }]);
    ipc.receive(IPC.chatSubscribe, [2, { hostAlias: 'vps-a', agentId: 'ag-2' }]);

    a1.emit('event', envelope('ag-1', 1));
    a1.emit('event', envelope('ag-3', 1)); // nobody watches this one
    b.emit('event', envelope('ag-1', 1)); // same agent id, other server
    a1.emit('event', envelope('ag-2', 1));
    expect(sent).toEqual([
      [IPC.chatEvent, 1, envelope('ag-1', 1)],
      [IPC.chatEvent, 2, envelope('ag-2', 1)],
    ]);

    // Reconnection: the HostManager attaches a new client; the old one is dropped, the subscription follows.
    sent = [];
    const a2 = attach('vps-a');
    a1.emit('event', envelope('ag-1', 2)); // late event of the old client
    a2.emit('event', envelope('ag-1', 3));
    expect(sent).toEqual([[IPC.chatEvent, 1, envelope('ag-1', 3)]]);
    expect(a1.listenerCount()).toBe(0);

    // Resync and summaries from the live client, keyed by server + agent.
    sent = [];
    a2.emit('resync', 'ag-1');
    a2.emit('agent', summary('ag-1', 'API #1'));
    a2.emit('welcome', [summary('ag-2', 'API #2')]);
    expect(sent).toEqual([
      [IPC.chatResync, { hostAlias: 'vps-a', agentId: 'ag-1' }],
      [IPC.chatAgent, { hostAlias: 'vps-a', agentId: 'ag-1' }, summary('ag-1', 'API #1')],
      [IPC.chatAgent, { hostAlias: 'vps-a', agentId: 'ag-2' }, summary('ag-2', 'API #2')],
    ]);

    // Unsubscribing stops the forwarding; every envelope still reaches the notifier, with the agent's name.
    sent = [];
    ipc.receive(IPC.chatUnsubscribe, [1]);
    a2.emit('event', envelope('ag-1', 4));
    expect(sent).toEqual([]);
    expect(agentEvents.at(-1)).toEqual([{ hostAlias: 'vps-a', agentId: 'ag-1' }, envelope('ag-1', 4), 'API #1']);

    // A reloaded page starts over: old subscriptions and the chat focus are dropped.
    ipc.receive(IPC.chatSetFocused, [{ hostAlias: 'vps-a', agentId: 'ag-2' }]);
    expect(ipc.focusedKey()).toEqual({ hostAlias: 'vps-a', agentId: 'ag-2' });
    ipc.receive(IPC.rendererReady, []);
    expect(ipc.focusedKey()).toBeNull();
    a2.emit('event', envelope('ag-2', 2));
    expect(sent).toEqual([]);

    // Disposing drops every client listener.
    ipc.dispose();
    expect(a2.listenerCount()).toBe(0);
    expect(b.listenerCount()).toBe(0);
  });

  it('rooms.add broadcasts directoriesLoaded', async () => {
    const ipc = createIpc(deps());
    const added = await ipc.handle(IPC.roomsAdd, [{ hostAlias: 'vps-a', path: '/srv/api', name: 'API' }]);
    expect(added).toEqual({ ok: true, value: { roomId: 'r1', hostAlias: 'vps-a', path: '/srv/api', name: 'API' } });
    expect(broadcasts).toEqual([
      { type: 'directoriesLoaded', directories: [{ name: 'API', path: 'room://r1', source: 'host' }] },
    ]);

    // A server that is not in the ssh config is refused, and nothing is announced.
    const unknown = await ipc.handle(IPC.roomsAdd, [{ hostAlias: 'nope', path: '/srv', name: '' }]);
    expect(unknown).toEqual({ ok: false, error: { message: 'Servidor desconhecido: nope.' } });
    expect(rooms).toHaveLength(1);
    expect(broadcasts).toHaveLength(1);

    expect(await ipc.handle(IPC.roomsList, [])).toEqual({ ok: true, value: rooms });
    attach('vps-a');
    expect(await ipc.handle(IPC.roomsRemove, ['r1'])).toEqual({ ok: true, value: undefined });
    expect(broadcasts.at(-1)).toEqual({ type: 'directoriesLoaded', directories: [] });
  });

  it('rooms.launch creates an agent in the room, and unknown rooms are refused', async () => {
    rooms.push({ roomId: 'r1', hostAlias: 'vps-a', path: '/srv/api', name: 'API' });
    const ipc = createIpc(deps());
    expect(await ipc.handle(IPC.roomsLaunch, ['r1'])).toEqual({ ok: true, value: undefined });
    expect(launched).toEqual(['room://r1']);
    expect((await ipc.handle(IPC.roomsLaunch, ['nope'])).ok).toBe(false);
    expect((await ipc.handle(IPC.roomsLaunch, [7])).ok).toBe(false);
    expect(launched).toHaveLength(1);
  });

  it('rooms.listSessions asks the room host client for the room folder only', async () => {
    rooms.push({ roomId: 'r1', hostAlias: 'vps-a', path: '/srv/api', name: 'API' });
    rooms.push({ roomId: 'r2', hostAlias: 'vps-c', path: '/srv/web', name: 'Web' });
    const ipc = createIpc(deps());
    const a = attach('vps-a');
    a.result = { sessions: [], hasMore: false };
    expect(await ipc.handle(IPC.roomsListSessions, ['r1', 30, 30])).toEqual({ ok: true, value: { sessions: [], hasMore: false } });
    expect(a.requests).toEqual([{ type: 'sessions.list', dir: '/srv/api', offset: 30, limit: 30 }]);
    // No client for the room's server.
    expect(await ipc.handle(IPC.roomsListSessions, ['r2', 0, 30]))
      .toEqual({ ok: false, error: { message: 'vps-c: servidor não conectado.' } });
    // Bad input never reaches the client.
    for (const args of [['nope', 0, 30], ['r1', -1, 30], ['r1', 0, 31], ['r1', 0, 0], ['r1', 1.5, 30], ['r1', '0', 30], [3, 0, 30], ['r1', 0]]) {
      expect((await ipc.handle(IPC.roomsListSessions, args)).ok, JSON.stringify(args)).toBe(false);
    }
    expect(a.requests).toHaveLength(1);
  });

  it('rooms.importSession forwards the session with its listed title and validates the input', async () => {
    rooms.push({ roomId: 'r1', hostAlias: 'vps-a', path: '/srv/api', name: 'API' });
    const ipc = createIpc(deps());
    const a = attach('vps-a');
    a.result = { sessions: [{ sessionId: 's-1', title: 'Corrigir o login', lastModified: 1, fileSize: null, gitBranch: null }], hasMore: false };
    await ipc.handle(IPC.roomsListSessions, ['r1', 0, 30]);

    expect(await ipc.handle(IPC.roomsImportSession, ['r1', 's-1', true])).toEqual({ ok: true, value: undefined });
    expect(imported).toEqual([['r1', { sessionId: 's-1', fork: true, title: 'Corrigir o login' }]]);
    // A session never listed keeps no title (the bridge applies the fallback name).
    await ipc.handle(IPC.roomsImportSession, ['r1', 's-9', false]);
    expect(imported[1]).toEqual(['r1', { sessionId: 's-9', fork: false, title: '' }]);

    for (const args of [['nope', 's-1', true], ['r1', '', true], ['r1', 's'.repeat(300), true], ['r1', 's-1', 'sim'], ['r1', 's-1'], ['r1', 5, true], ['r1', 'a\u0000b', true]]) {
      expect((await ipc.handle(IPC.roomsImportSession, args)).ok, JSON.stringify(args)).toBe(false);
    }
    expect(imported).toHaveLength(2);
  });

  it('removing a room with open agents is blocked', async () => {
    rooms.push({ roomId: 'r1', hostAlias: 'vps-a', path: '/srv/api', name: 'API' });
    openAgents.set('r1', 2);
    const ipc = createIpc(deps());
    attach('vps-a');
    expect(await ipc.handle(IPC.roomsAgentCounts, [])).toEqual({ ok: true, value: { r1: 2 } });
    expect(await ipc.handle(IPC.roomsRemove, ['r1']))
      .toEqual({ ok: false, error: { message: 'A sala tem agentes abertos: feche-os antes de remover.' } });
    expect(rooms).toHaveLength(1);
    expect(broadcasts).toEqual([]);
    openAgents.set('r1', 0);
    expect((await ipc.handle(IPC.roomsRemove, ['r1'])).ok).toBe(true);
    expect(rooms).toHaveLength(0);
  });

  it('removing a room needs its server connected (the open-agent count is unknown otherwise)', async () => {
    rooms.push({ roomId: 'r1', hostAlias: 'vps-c', path: '/srv/web', name: 'Web' });
    const ipc = createIpc(deps());
    // Nenhum cliente do vps-c nesta execução: a contagem (0) não diz nada.
    expect(await ipc.handle(IPC.roomsRemove, ['r1']))
      .toEqual({ ok: false, error: { message: 'Conecte o servidor antes de remover a sala.' } });
    expect(rooms).toHaveLength(1);
    expect(broadcasts).toEqual([]);

    attach('vps-c');
    expect(await ipc.handle(IPC.roomsRemove, ['r1'])).toEqual({ ok: true, value: undefined });
    expect(rooms).toHaveLength(0);
  });

  it('rooms.listDirs asks the host client and needs a connected server', async () => {
    const ipc = createIpc(deps());
    const a = attach('vps-a');
    a.result = { path: '/srv', parent: '/', dirs: [{ name: 'api', path: '/srv/api' }] };
    expect(await ipc.handle(IPC.roomsListDirs, ['vps-a', '/srv']))
      .toEqual({ ok: true, value: { path: '/srv', parent: '/', dirs: [{ name: 'api', path: '/srv/api' }] } });
    expect(a.requests).toEqual([{ type: 'fs.listDirs', path: '/srv' }]);
    expect(await ipc.handle(IPC.roomsListDirs, ['vps-c', '/']))
      .toEqual({ ok: false, error: { message: 'vps-c: servidor não conectado.' } });
  });

  it('hosts calls go to the HostManager and changes reach the window', async () => {
    const ipc = createIpc(deps());
    expect(await ipc.handle(IPC.hostsList, [])).toEqual({ ok: true, value: hosts });
    await ipc.handle(IPC.hostsConnect, ['vps-a']);
    await ipc.handle(IPC.hostsConnect, ['vps-b', { value: 's3gr3d0', remember: true }]);
    await ipc.handle(IPC.hostsDisconnect, ['vps-a']);
    expect(connectCalls).toEqual([['vps-a', undefined], ['vps-b', { value: 's3gr3d0', remember: true }]]);
    expect(disconnectCalls).toEqual(['vps-a']);

    for (const fn of changeListeners) fn(hosts);
    expect(sent).toEqual([[IPC.hostsChanged, hosts]]);
    // The password only goes in: nothing that leaves toward the page carries it.
    expect(JSON.stringify(sent)).not.toContain('s3gr3d0');

    keys.set(7, { hostAlias: 'vps-a', agentId: 'ag-1' });
    expect(await ipc.handle(IPC.chatKeyOf, [7])).toEqual({ ok: true, value: { hostAlias: 'vps-a', agentId: 'ag-1' } });
    expect(await ipc.handle(IPC.chatKeyOf, [8])).toEqual({ ok: true, value: null });
  });

  it('chat.summaryOf answers the last summary the bridge saw, or null', async () => {
    const ipc = createIpc(deps());
    summaries.set('vps-a/ag-1', { ...summary('ag-1', 'API #1'), state: 'working' });
    expect(await ipc.handle(IPC.chatSummaryOf, [{ hostAlias: 'vps-a', agentId: 'ag-1' }]))
      .toEqual({ ok: true, value: { ...summary('ag-1', 'API #1'), state: 'working' } });
    // Same id on another server, or an agent never seen: null (the drawer shows "—").
    expect(await ipc.handle(IPC.chatSummaryOf, [{ hostAlias: 'vps-b', agentId: 'ag-1' }])).toEqual({ ok: true, value: null });
    expect(await ipc.handle(IPC.chatSummaryOf, [{ hostAlias: 'vps-a', agentId: 'ag-9' }])).toEqual({ ok: true, value: null });
    expect(ipc.invokeChannels).toContain(IPC.chatSummaryOf);
  });

  it('ipc rejects malformed renderer input', async () => {
    const ipc = createIpc(deps());
    const a = attach('vps-a');
    const bad = async (channel: string, args: unknown[]) => {
      const result = await ipc.handle(channel, args);
      expect(result.ok, `${channel} ${JSON.stringify(args)}`).toBe(false);
    };

    await bad(IPC.hostsConnect, [42]);
    await bad(IPC.hostsConnect, ['']);
    await bad(IPC.hostsConnect, ['vps-a', 'senha']);
    await bad(IPC.hostsConnect, ['vps-a', { value: 5, remember: true }]);
    await bad(IPC.hostsConnect, ['vps-a', { value: 'x', remember: 'sim' }]);
    await bad(IPC.hostsConnect, ['vps-a', { value: '', remember: false }]);
    await bad(IPC.hostsConnect, ['x'.repeat(300)]);
    await bad(IPC.hostsDisconnect, [{}]);
    await bad(IPC.roomsAdd, [null]);
    await bad(IPC.roomsAdd, [{ hostAlias: 'vps-a', path: '/srv' }]);
    await bad(IPC.roomsAdd, [{ hostAlias: 'vps-a', path: 7, name: 'x' }]);
    await bad(IPC.roomsAdd, [{ hostAlias: 'vps-a', path: '/a\u0000b', name: 'x' }]);
    await bad(IPC.roomsRemove, [3]);
    await bad(IPC.roomsListDirs, ['vps-a']);
    await bad(IPC.roomsListDirs, ['vps-a', '']);
    await bad(IPC.chatKeyOf, ['7']);
    await bad(IPC.chatKeyOf, [1.5]);
    await bad(IPC.chatSummaryOf, [null]);
    await bad(IPC.chatSummaryOf, [{ hostAlias: 'vps-a' }]);
    await bad(IPC.chatSummaryOf, [{ hostAlias: 'vps-a', agentId: 'a\u0000b' }]);
    await bad(IPC.chatSummaryOf, ['vps-a/ag-1']);
    await bad(IPC.chatRequest, [null, { type: 'host.info' }]);
    await bad(IPC.chatRequest, [{ hostAlias: 'vps-a' }, { type: 'host.info' }]);
    await bad(IPC.chatRequest, [{ hostAlias: 'vps-a', agentId: 'ag-1' }, { type: 'agent.send', agentId: 'ag-1' }]);
    await bad(IPC.chatRequest, [{ hostAlias: 'vps-a', agentId: 'ag-1' }, { type: 'shell.exec', cmd: 'rm' }]);
    await bad(IPC.chatRequest, [{ hostAlias: 'vps-a', agentId: 'ag-1' }, 'host.info']);
    await bad('chat:unknown', []);
    expect(connectCalls).toEqual([]);
    expect(disconnectCalls).toEqual([]);
    expect(rooms).toEqual([]);
    expect(a.requests).toEqual([]);

    // Fire-and-forget messages with a bad shape are ignored, never thrown.
    ipc.receive(IPC.chatSubscribe, ['1', { hostAlias: 'vps-a', agentId: 'ag-1' }]);
    ipc.receive(IPC.chatSubscribe, [1, { hostAlias: 'vps-a' }]);
    ipc.receive(IPC.chatSetFocused, [{ hostAlias: 5, agentId: 'ag-1' }]);
    ipc.receive('chat:unknown', [1]);
    a.emit('event', envelope('ag-1', 1));
    expect(sent).toEqual([]);
    expect(ipc.focusedKey()).toBeNull();

    // Extra fields in a request are dropped before it reaches the service.
    await ipc.handle(IPC.chatRequest, [
      { hostAlias: 'vps-a', agentId: 'ag-1' }, { type: 'agent.interrupt', agentId: 'ag-1', extra: 'x' },
    ]);
    expect(a.requests).toEqual([{ type: 'agent.interrupt', agentId: 'ag-1' }]);
  });
  it('keeps the away notice for the page until it is dismissed', async () => {
    const ipc = createIpc(deps());
    expect(await ipc.handle(IPC.awayGet, [])).toEqual({ ok: true, value: null });

    ipc.showAway('Enquanto você estava fora: 2 terminaram.');
    expect(sent).toContainEqual([IPC.awayChanged, 'Enquanto você estava fora: 2 terminaram.']);
    // A page that loads later (or reloads) still gets it.
    ipc.receive(IPC.rendererReady, []);
    expect(await ipc.handle(IPC.awayGet, [])).toEqual({ ok: true, value: 'Enquanto você estava fora: 2 terminaram.' });

    ipc.receive(IPC.awayDismiss, []);
    expect(await ipc.handle(IPC.awayGet, [])).toEqual({ ok: true, value: null });
  });

  it('music: the page reads the library and asks to choose the folder, never sending a path', async () => {
    const ipc = createIpc(deps());
    expect(await ipc.handle(IPC.musicGet, [])).toEqual({ ok: true, value: musicLibrary });
    expect(await ipc.handle(IPC.musicChooseFolder, ['C:\Windows'])).toEqual({
      ok: true, value: { ...musicLibrary, folder: 'C:\Músicas' },
    });
    expect(musicChooseCalls).toBe(1); // the folder comes from the Windows dialog, not from the page's argument
  });

  it('opening and leaving a chat marks its agent as seen', () => {
    const seen: AgentKey[] = [];
    const base = deps();
    const ipc = createIpc({ ...base, bridge: { ...base.bridge, markSeen: (key) => { seen.push(key); } } });
    const a1 = { hostAlias: 'vps-a', agentId: 'a1' };
    const a2 = { hostAlias: 'vps-a', agentId: 'a2' };
    ipc.receive(IPC.chatSetFocused, [a1]);
    expect(seen).toEqual([a1]);
    ipc.receive(IPC.chatSetFocused, [a2]); // switching: the one left and the one opened
    ipc.receive(IPC.chatSetFocused, [null]);
    ipc.receive(IPC.chatSetFocused, [{ hostAlias: '', agentId: 'x' }]); // malformed: ignored
    expect(seen).toEqual([a1, a1, a2, a2]);
    expect(ipc.focusedKey()).toBeNull();
  });
});
