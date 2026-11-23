import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ServiceClient } from '@escritorio-ia/connection';
import type { AgentSummary, ClientRequest } from '@escritorio-ia/protocol';
import { AgentStateStore } from '../../vendor/pixel-agents/server/src/agentStateStore.js';
import { FileStateAdapter } from '../../vendor/pixel-agents/server/src/fileStateAdapter.js';
import { RemoteBridge, type AgentKey } from '../src/main/remoteBridge.js';
import { RoomStore } from '../src/main/rooms.js';

type Listener = (...args: never[]) => void;

class FakeClient {
  readonly requests: ClientRequest[] = [];
  /** O segundo argumento de cada `request` (o prazo próprio). */
  readonly options: unknown[] = [];
  respond: (request: ClientRequest) => unknown = () => ({});
  private readonly listeners = new Map<string, Set<Listener>>();
  on(name: string, fn: Listener): () => void {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
    };
  }
  async request<T>(request: ClientRequest, opts?: unknown): Promise<T> {
    this.requests.push(request);
    this.options.push(opts);
    return (await this.respond(request)) as T;
  }
  /** `agent_updated` do serviço. */
  agent(s: AgentSummary): void {
    for (const fn of [...(this.listeners.get('agent') ?? [])]) (fn as (a: AgentSummary) => void)(s);
  }
  asClient(): ServiceClient {
    return this as unknown as ServiceClient;
  }
}

/** Como o ServiceClient ao esgotar o prazo de um pedido. */
const timeout = () => Object.assign(new Error('O serviço não respondeu a tempo.'), { code: 'timeout' });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function summary(agentId: string, over: Partial<AgentSummary> = {}): AgentSummary {
  return {
    agentId, name: 'x', cwd: '/home/app-x', sessionId: null, model: 'default', permissionMode: 'default',
    state: 'idle', pending: [], createdAt: '2026-11-23T10:00:00.000Z', lastActivityAt: '2026-11-23T10:00:00.000Z',
    lastSeq: 0, ...over,
  };
}

describe('RemoteBridge.importSession', () => {
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, PIXEL_AGENTS_HOME: process.env.PIXEL_AGENTS_HOME };
  let tmp: string;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-import-'));
    fs.mkdirSync(path.join(tmp, 'home'));
    process.env.HOME = path.join(tmp, 'home');
    process.env.USERPROFILE = path.join(tmp, 'home');
  });
  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  function setup() {
    const dir = fs.mkdtempSync(path.join(tmp, 'case-'));
    process.env.PIXEL_AGENTS_HOME = path.join(dir, 'office');
    const store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    const rooms = new RoomStore(path.join(dir, 'rooms.json'));
    const room = rooms.add({ hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    const client = new FakeClient();
    let online = true;
    const launched: Array<[AgentKey, number]> = [];
    const bridge = new RemoteBridge({
      store, rooms, uiStateFile: path.join(dir, 'agents-ui.json'),
      clientFor: () => (online ? client.asClient() : null),
      onAgentLaunched: (key, officeId) => launched.push([key, officeId]),
    });
    bridge.attachHost('vps-a', client.asClient());
    return { bridge, client, room, rooms, launched, offline: () => { online = false; } };
  }

  it('importSession creates the agent with resume and opens its chat', async () => {
    const t = setup();
    t.client.respond = (req) => (req.type === 'agent.create' ? summary('a7', { name: req.name }) : {});

    await t.bridge.importSession(t.room.roomId, { sessionId: 's-1', fork: true, title: 'Corrigir o login' });
    expect(t.client.requests).toEqual([{
      type: 'agent.create', name: 'Corrigir o login', cwd: '/home/app-x', model: 'default', permissionMode: 'default',
      resume: { sessionId: 's-1', fork: true },
    }]);
    const id = t.bridge.officeIdOf({ hostAlias: 'vps-a', agentId: 'a7' });
    expect(id).not.toBeNull();
    expect(t.launched).toEqual([[{ hostAlias: 'vps-a', agentId: 'a7' }, id]]);

    // Continue (no fork); a long title is cut to 40 characters, an empty one gets the fallback name.
    await t.bridge.importSession(t.room.roomId, { sessionId: 's-2', fork: false, title: 'x'.repeat(60) });
    expect(t.client.requests[1]).toMatchObject({ name: 'x'.repeat(40), resume: { sessionId: 's-2', fork: false } });
    await t.bridge.importSession(t.room.roomId, { sessionId: 's-3', fork: false, title: '   ' });
    expect(t.client.requests[2]).toMatchObject({ name: 'Conversa importada' });
  });

  it('importSession is refused for an unknown room or an offline server', async () => {
    const t = setup();
    await expect(t.bridge.importSession('nope', { sessionId: 's', fork: false, title: 't' })).rejects.toThrow(/Sala não encontrada/);
    t.offline();
    await expect(t.bridge.importSession(t.room.roomId, { sessionId: 's', fork: false, title: 't' })).rejects.toThrow(/está desconectado/);
    expect(t.client.requests).toEqual([]);
  });

  it('a slow import keeps going and opens the chat when the agent arrives', async () => {
    const t = setup();
    const input = { sessionId: 's-big', fork: false, title: 'Conversa enorme' };
    t.client.respond = (req) => {
      if (req.type === 'agent.create') throw timeout();
      return {};
    };

    await expect(t.bridge.importSession(t.room.roomId, input)).rejects.toThrow('Ainda importando a conversa no servidor…');
    // A importação lê a conversa inteira no servidor: o pedido espera 3 minutos.
    expect(t.client.options).toEqual([{ timeoutMs: 180_000 }]);
    expect(t.launched).toEqual([]);

    // Ainda pendente: a mesma conversa na mesma sala é recusada, sem outro pedido.
    await expect(t.bridge.importSession(t.room.roomId, input)).rejects.toThrow('Esta conversa já está sendo importada.');
    expect(t.client.requests).toHaveLength(1);

    // O serviço termina e avisa (agent_updated): o personagem aparece e o chat abre, uma vez.
    t.client.agent(summary('a8', { name: 'Conversa enorme' }));
    const id = t.bridge.officeIdOf({ hostAlias: 'vps-a', agentId: 'a8' });
    expect(id).not.toBeNull();
    expect(t.launched).toEqual([[{ hostAlias: 'vps-a', agentId: 'a8' }, id]]);
    t.client.agent(summary('a8', { name: 'Conversa enorme', state: 'working' }));
    expect(t.launched).toHaveLength(1);

    // Não está mais pendente: importar de novo cria outro agente.
    t.client.respond = (req) => (req.type === 'agent.create' ? summary('a9', { name: req.name }) : {});
    await t.bridge.importSession(t.room.roomId, input);
    expect(t.launched.at(-1)?.[0]).toEqual({ hostAlias: 'vps-a', agentId: 'a9' });
  });

  it('a timeout after the agent already arrived opens its chat as a success', async () => {
    const t = setup();
    t.client.respond = (req) => {
      if (req.type !== 'agent.create') return {};
      t.client.agent(summary('a5', { name: req.name }));
      throw timeout();
    };
    await t.bridge.importSession(t.room.roomId, { sessionId: 's-5', fork: true, title: 'Chegou antes' });
    const id = t.bridge.officeIdOf({ hostAlias: 'vps-a', agentId: 'a5' });
    expect(t.launched).toEqual([[{ hostAlias: 'vps-a', agentId: 'a5' }, id]]);
  });

  it('the same conversation cannot be imported twice at once', async () => {
    const t = setup();
    const other = t.rooms.add({ hostAlias: 'vps-a', path: '/home/app-y', name: 'App Y' });
    const pending = deferred<AgentSummary>();
    let n = 0;
    t.client.respond = (req) => {
      if (req.type !== 'agent.create') return {};
      return req.name === 'Primeira' ? pending.promise : summary(`x${++n}`, { name: req.name, cwd: req.cwd });
    };

    const first = t.bridge.importSession(t.room.roomId, { sessionId: 's-1', fork: false, title: 'Primeira' });
    // A mesma conversa (cópia ou continuação) na mesma sala: recusada antes de chegar ao serviço.
    await expect(t.bridge.importSession(t.room.roomId, { sessionId: 's-1', fork: true, title: 'Primeira' }))
      .rejects.toThrow('Esta conversa já está sendo importada.');
    expect(t.client.requests).toHaveLength(1);
    // Outra conversa, ou a mesma em outra sala, segue.
    await t.bridge.importSession(t.room.roomId, { sessionId: 's-2', fork: false, title: 'Segunda' });
    await t.bridge.importSession(other.roomId, { sessionId: 's-1', fork: false, title: 'Na outra sala' });
    expect(t.client.requests).toHaveLength(3);

    pending.resolve(summary('a1', { name: 'Primeira' }));
    await first;
    // Concluída: pode ser importada de novo.
    await t.bridge.importSession(t.room.roomId, { sessionId: 's-1', fork: false, title: 'Primeira de novo' });
    expect(t.client.requests).toHaveLength(4);

    // Uma falha (que não é o prazo) libera na hora.
    t.client.respond = () => {
      throw new Error('Conversa não encontrada.');
    };
    const failed = { sessionId: 's-3', fork: false, title: 'Falha' };
    await expect(t.bridge.importSession(t.room.roomId, failed)).rejects.toThrow('Conversa não encontrada.');
    await expect(t.bridge.importSession(t.room.roomId, failed)).rejects.toThrow('Conversa não encontrada.');
  });

  it('a timed-out import is forgotten when its server goes offline', async () => {
    const t = setup();
    t.client.respond = (req) => {
      if (req.type === 'agent.create') throw timeout();
      return {};
    };
    const input = { sessionId: 's-lost', fork: false, title: 'Perdida' };
    await expect(t.bridge.importSession(t.room.roomId, input)).rejects.toThrow('Ainda importando a conversa no servidor…');
    t.bridge.hostOffline('vps-a');
    t.client.respond = (req) => (req.type === 'agent.create' ? summary('a3', { name: req.name }) : {});
    await t.bridge.importSession(t.room.roomId, input);
    const id = t.bridge.officeIdOf({ hostAlias: 'vps-a', agentId: 'a3' });
    expect(t.launched).toEqual([[{ hostAlias: 'vps-a', agentId: 'a3' }, id]]);
  });
});
