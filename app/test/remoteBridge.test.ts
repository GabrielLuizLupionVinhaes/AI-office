import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ServiceClient } from '@escritorio-ia/connection';
import type {
  AgentEvent, AgentSummary, AssistantBlock, ClientRequest, PendingRequest, RequestKind,
} from '@escritorio-ia/protocol';
import type { RemoteLauncher } from '../../vendor/pixel-agents/server/src/types.js';
import { resendAgentActivity } from '../../vendor/pixel-agents/server/src/agentActivityResend.js';
import { agentCreatedMessage } from '../../vendor/pixel-agents/server/src/agentMessages.js';
import { AgentStateStore } from '../../vendor/pixel-agents/server/src/agentStateStore.js';
import { handleClientMessage } from '../../vendor/pixel-agents/server/src/clientMessageHandler.js';
import { FileStateAdapter } from '../../vendor/pixel-agents/server/src/fileStateAdapter.js';
import { RemoteBridge, type AgentKey } from '../src/main/remoteBridge.js';
import { RoomStore } from '../src/main/rooms.js';

type Msg = Record<string, unknown>;
type Listener = (...args: never[]) => void;

/** Stands in for the ServiceClient: emits welcome/events/summaries on demand and records the requests. */
class FakeClient {
  readonly requests: ClientRequest[] = [];
  respond: (request: ClientRequest) => unknown = () => ({});
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly seqs = new Map<string, number>();

  on(name: string, fn: Listener): () => void {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
    };
  }

  listenerCount(): number {
    return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0);
  }

  async request<T>(request: ClientRequest): Promise<T> {
    this.requests.push(request);
    return (await this.respond(request)) as T;
  }

  welcome(agents: AgentSummary[]): void {
    for (const agent of agents) this.seqs.set(agent.agentId, agent.lastSeq);
    this.emit('welcome', agents);
  }

  event(agentId: string, event: AgentEvent): void {
    const seq = (this.seqs.get(agentId) ?? 0) + 1;
    this.seqs.set(agentId, seq);
    this.emit('event', { agentId, seq, at: Date.now(), event });
  }

  agent(summary: AgentSummary): void {
    this.emit('agent', summary);
  }

  asClient(): ServiceClient {
    return this as unknown as ServiceClient;
  }

  private emit(name: string, ...args: unknown[]): void {
    for (const fn of [...(this.listeners.get(name) ?? [])]) (fn as (...a: unknown[]) => void)(...args);
  }
}

function summary(agentId: string, over: Partial<AgentSummary> = {}): AgentSummary {
  return {
    agentId, name: `App X #${agentId}`, cwd: '/home/app-x', sessionId: null, model: 'default', permissionMode: 'default',
    state: 'idle', pending: [], createdAt: '2026-11-23T10:00:00.000Z', lastActivityAt: '2026-11-23T10:00:00.000Z',
    lastSeq: 0, ...over,
  };
}

function request(requestId: string, kind: RequestKind, toolName: string, toolUseId: string | null,
  input: Record<string, unknown> = {}): PendingRequest {
  return { requestId, kind, toolName, toolUseId, displayName: null, description: null, input, canPersist: kind === 'permission' };
}

const toolUse = (id: string, name: string, input: unknown): AssistantBlock => ({ type: 'tool_use', id, name, input });

function assistant(blocks: AssistantBlock[], model = 'claude-opus-4-5', source: 'live' | 'history' = 'live'): AgentEvent {
  return { type: 'assistant_message', messageId: `msg-${Math.random()}`, model, blocks, source };
}

const toolResult = (toolUseId: string): AgentEvent => ({ type: 'tool_result', toolUseId, isError: false, content: 'ok' });
const turnEnd: AgentEvent = { type: 'turn_end', subtype: 'success', isError: false, durationMs: 1200, costUsd: null, resultText: 'feito' };

async function waitUntil(condition: () => boolean, ms = 2_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('RemoteBridge', () => {
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, PIXEL_AGENTS_HOME: process.env.PIXEL_AGENTS_HOME };
  let tmp: string;
  let count = 0;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-bridge-'));
    // Nothing here may reach the real profile: the home of this process is an empty folder.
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

  const freshDir = () => path.join(tmp, `case-${++count}`);

  /** One app run: the vendor store (as the office server makes it), the rooms, the bridge and what the office was told. */
  function setup(dir = freshDir()) {
    process.env.PIXEL_AGENTS_HOME = path.join(dir, 'office');
    const store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    const out: Msg[] = [];
    store.on('agentAdded', (id, agent) => out.push(agentCreatedMessage(id, agent)));
    store.on('agentRemoved', (id) => out.push({ type: 'agentClosed', id }));
    store.on('broadcast', (message) => out.push(message));
    const rooms = new RoomStore(path.join(dir, 'rooms.json'));
    const clients = new Map<string, FakeClient>();
    const launched: Array<[AgentKey, number]> = [];
    const bridge = new RemoteBridge({
      store, rooms, uiStateFile: path.join(dir, 'agents-ui.json'),
      clientFor: (host) => clients.get(host)?.asClient() ?? null,
      onAgentLaunched: (key, officeId) => launched.push([key, officeId]),
    });
    return {
      dir, store, rooms, bridge, out, clients, launched,
      /** A new client for `host`, attached the way the HostManager does: before its welcome. */
      connect(host: string): FakeClient {
        const client = new FakeClient();
        clients.set(host, client);
        bridge.attachHost(host, client.asClient());
        return client;
      },
      idOf: (hostAlias: string, agentId: string) => bridge.officeIdOf({ hostAlias, agentId })!,
      mark: () => out.length,
      since: (mark: number) => out.slice(mark),
      statuses: (id: number) => out.filter((m) => m.type === 'agentStatus' && m.id === id),
      remote: (): RemoteLauncher => ({
        launch: (directoryPath, palette) => bridge.launch(directoryPath, palette),
        close: (officeAgentId) => bridge.close(officeAgentId),
        listDirectories: () => rooms.toDirectories(),
      }),
    };
  }

  it('welcome creates one character per remote agent in its room', () => {
    const t = setup();
    t.rooms.add({ hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    const a = t.connect('vps-a');
    expect(t.store.size).toBe(0);

    a.welcome([
      summary('a1'),
      summary('a2', { state: 'working', cwd: '/home/app-x/' }),
      summary('a3', { cwd: '/srv/novo' }),
    ]);
    // The same agent id on another server is another agent.
    t.connect('vps-b').welcome([summary('a1')]);

    const ids = [t.idOf('vps-a', 'a1'), t.idOf('vps-a', 'a2'), t.idOf('vps-a', 'a3'), t.idOf('vps-b', 'a1')];
    expect(new Set(ids).size).toBe(4);
    expect(t.store.size).toBe(4);
    expect(t.out.filter((m) => m.type === 'agentCreated').map((m) => m.id)).toEqual(ids);
    for (const id of ids) {
      const agent = t.store.get(id)!;
      expect(agent).toMatchObject({ id, providerId: 'remote', hooksOnly: true, jsonlFile: '', isExternal: false });
      expect(agent.palette).toEqual(expect.any(Number));
    }
    expect(t.bridge.keyOf(ids[3]!)).toEqual({ hostAlias: 'vps-b', agentId: 'a1' });
    expect(t.bridge.keyOf(999)).toBeNull();

    // Labelled with the room's name; a folder with no room gets one named after its last segment.
    expect(t.store.get(ids[0]!)!.directoryName).toBe('App X');
    expect(t.store.get(ids[1]!)!.directoryName).toBe('App X');
    const novo = t.rooms.findByHostPath('vps-a', '/srv/novo');
    expect(novo).toMatchObject({ hostAlias: 'vps-a', path: '/srv/novo', name: 'novo' });
    expect(t.store.get(ids[2]!)!.directoryName).toBe('novo');
    expect(t.rooms.findByHostPath('vps-b', '/home/app-x')).toMatchObject({ name: 'app-x' });
    expect(t.rooms.list()).toHaveLength(3);
    // ...and the office's drawer is told about the new rooms.
    const lastDirectories = t.out.filter((m) => m.type === 'directoriesLoaded').at(-1)!;
    expect(lastDirectories.directories).toEqual(expect.arrayContaining(t.rooms.toDirectories()));

    // A working agent shows as active; idle ones are just there.
    expect(t.statuses(ids[1]!)).toEqual([{ type: 'agentStatus', id: ids[1], status: 'active' }]);
    expect(t.statuses(ids[0]!)).toEqual([]);
  });

  it('tool_use and tool_result drive agentToolStart and agentToolDone', () => {
    const t = setup();
    const a = t.connect('vps-a');
    a.welcome([summary('a1')]);
    const id = t.idOf('vps-a', 'a1');
    const agent = t.store.get(id)!;

    const start = t.mark();
    a.event('a1', { type: 'state', state: 'working' });
    a.event('a1', assistant([
      { type: 'text', text: 'Vou olhar o login.' },
      toolUse('toolu_1', 'Read', { file_path: '/home/app-x/src/auth.ts' }),
      toolUse('toolu_2', 'Bash', { command: 'npm test' }),
    ]));
    a.event('a1', toolResult('toolu_1'));
    expect(t.since(start)).toEqual([
      { type: 'agentStatus', id, status: 'active' },
      { type: 'agentToolStart', id, toolId: 'toolu_1', status: 'Lendo auth.ts', toolName: 'Read' },
      { type: 'agentToolStart', id, toolId: 'toolu_2', status: 'Rodando npm test', toolName: 'Bash' },
      { type: 'agentToolDone', id, toolId: 'toolu_1' },
    ]);
    expect([...agent.activeToolIds]).toEqual(['toolu_2']);
    expect(agent.activeToolStatuses.get('toolu_2')).toBe('Rodando npm test');
    expect(agent.activeToolNames.get('toolu_2')).toBe('Bash');
    expect(agent).toMatchObject({ isWaiting: false, turnActive: true });

    // A page that connects now is shown what is running.
    const replay: Msg[] = [];
    resendAgentActivity((m) => replay.push(m), t.store);
    expect(replay).toContainEqual({ type: 'agentToolStart', id, toolId: 'toolu_2', status: 'Rodando npm test', toolName: 'Bash' });
    expect(replay).toContainEqual({ type: 'agentStatus', id, status: 'active' });

    // Repeats, results of unknown tools and imported history do not move the character.
    const quiet = t.mark();
    a.event('a1', assistant([toolUse('toolu_2', 'Bash', { command: 'npm test' })]));
    a.event('a1', toolResult('toolu_desconhecido'));
    a.event('a1', assistant([toolUse('toolu_h', 'Read', { file_path: '/x.ts' })], 'claude-opus-4-5', 'history'));
    expect(t.since(quiet)).toEqual([]);

    // A subtask's sub-character goes away with its result.
    const task = t.mark();
    a.event('a1', assistant([toolUse('toolu_t', 'Task', { description: 'Revisar o login' })]));
    a.event('a1', toolResult('toolu_t'));
    expect(t.since(task)).toEqual([
      { type: 'agentToolStart', id, toolId: 'toolu_t', status: 'Subtarefa: Revisar o login', toolName: 'Task' },
      { type: 'subagentClear', id, parentToolId: 'toolu_t' },
      { type: 'agentToolDone', id, toolId: 'toolu_t' },
    ]);
  });

  it('context usage fills the bar against 1M tokens, 200k for haiku-4-5', () => {
    const t = setup();
    const a = t.connect('vps-a');
    a.welcome([summary('opus'), summary('haiku', { model: 'claude-haiku-4-5' })]);
    const opus = t.idOf('vps-a', 'opus');
    const haiku = t.idOf('vps-a', 'haiku');

    const mark = t.mark();
    a.event('opus', assistant([{ type: 'text', text: 'oi' }], 'claude-opus-4-5-20251101'));
    a.event('opus', { type: 'context', usedTokens: 48_000 });
    a.event('haiku', { type: 'context', usedTokens: 150_000 });
    expect(t.since(mark)).toEqual([
      { type: 'agentContextUsage', id: opus, contextTokens: 48_000, maxContextTokens: 1_000_000 },
      { type: 'agentContextUsage', id: haiku, contextTokens: 150_000, maxContextTokens: 200_000 },
    ]);
    expect(t.store.get(opus)).toMatchObject({ contextTokens: 48_000, maxContextTokens: 1_000_000, contextReported: true });

    // The model that answered decides: 'default' resolving to haiku-4-5 uses the smaller window.
    const switched = t.mark();
    a.event('opus', assistant([{ type: 'text', text: 'oi' }], 'claude-haiku-4-5-20251001'));
    a.event('opus', { type: 'context', usedTokens: 10_000 });
    expect(t.since(switched)).toEqual([
      { type: 'agentContextUsage', id: opus, contextTokens: 10_000, maxContextTokens: 200_000 },
    ]);
  });

  it('permission requests raise and clear the permission bubble', () => {
    const t = setup();
    const a = t.connect('vps-a');
    a.welcome([summary('a1', { state: 'working' })]);
    const id = t.idOf('vps-a', 'a1');
    const agent = t.store.get(id)!;
    a.event('a1', assistant([toolUse('toolu_9', 'Edit', { file_path: '/home/app-x/auth.ts' })]));

    const raised = t.mark();
    a.event('a1', { type: 'request', request: request('r1', 'permission', 'Edit', 'toolu_9') });
    expect(t.since(raised)).toEqual([{ type: 'agentToolPermission', id }]);
    expect(agent.permissionSent).toBe(true);
    // A page that connects during the wait still gets the bubble.
    const replay: Msg[] = [];
    resendAgentActivity((m) => replay.push(m), t.store);
    expect(replay).toContainEqual({
      type: 'agentToolStart', id, toolId: 'toolu_9', status: 'Editando auth.ts', toolName: 'Edit', permissionActive: true,
    });

    const cleared = t.mark();
    a.event('a1', { type: 'request_resolved', requestId: 'r1', outcome: 'allowed' });
    expect(t.since(cleared)).toEqual([
      { type: 'agentToolPermissionClear', id },
      { type: 'agentStatus', id, status: 'active' },
    ]);
    expect(agent.permissionSent).toBe(false);

    // A permission for a tool the office has not seen brings the tool along (the bubble hangs on it).
    const unseen = t.mark();
    a.event('a1', { type: 'request', request: request('r2', 'permission', 'Bash', 'toolu_10', { command: 'rm -rf dist' }) });
    expect(t.since(unseen)).toEqual([
      { type: 'agentToolStart', id, toolId: 'toolu_10', status: 'Rodando rm -rf dist', toolName: 'Bash' },
      { type: 'agentToolPermission', id },
    ]);
    // Cancelled (the agent stopped): the bubble goes, the character does not start working again.
    const cancelled = t.mark();
    a.event('a1', { type: 'request_resolved', requestId: 'r2', outcome: 'cancelled' });
    expect(t.since(cancelled)).toEqual([{ type: 'agentToolPermissionClear', id }]);
  });

  it('turn_end shows done; questions show waiting for input', () => {
    const t = setup();
    const a = t.connect('vps-a');
    a.welcome([summary('a1', { state: 'working' })]);
    const id = t.idOf('vps-a', 'a1');
    const agent = t.store.get(id)!;
    a.event('a1', assistant([toolUse('toolu_1', 'Read', { file_path: '/a.ts' })]));

    const done = t.mark();
    a.event('a1', turnEnd);
    a.event('a1', { type: 'state', state: 'idle' });
    expect(t.since(done)).toEqual([
      { type: 'agentToolsClear', id },
      { type: 'agentStatus', id, status: 'waiting' }, // no awaitingInput: finished
    ]);
    expect(t.since(done)[1]).not.toHaveProperty('awaitingInput');
    expect(agent).toMatchObject({ isWaiting: true, turnActive: false, permissionSent: false });
    expect(agent.activeToolIds.size).toBe(0);

    // The next turn asks a question: waiting for the user's answer.
    const asked = t.mark();
    a.event('a1', { type: 'state', state: 'working' });
    a.event('a1', assistant([toolUse('toolu_q', 'AskUserQuestion', { questions: [] })]));
    a.event('a1', { type: 'request', request: request('q1', 'question', 'AskUserQuestion', 'toolu_q') });
    expect(t.since(asked)).toEqual([
      { type: 'agentStatus', id, status: 'active' },
      { type: 'agentToolStart', id, toolId: 'toolu_q', status: 'Fazendo uma pergunta', toolName: 'AskUserQuestion' },
      { type: 'agentStatus', id, status: 'waiting', awaitingInput: true },
    ]);
    expect(agent).toMatchObject({ isWaiting: true, turnActive: false });
    const answered = t.mark();
    a.event('a1', { type: 'request_resolved', requestId: 'q1', outcome: 'answered' });
    expect(t.since(answered)).toEqual([{ type: 'agentStatus', id, status: 'active' }]);

    // A plan to approve waits for input too.
    const plan = t.mark();
    a.event('a1', { type: 'request', request: request('p1', 'plan', 'ExitPlanMode', null) });
    expect(t.since(plan)).toEqual([{ type: 'agentStatus', id, status: 'waiting', awaitingInput: true }]);
    a.event('a1', { type: 'request_resolved', requestId: 'p1', outcome: 'allowed' });

    // An error stops the agent; it waits for the user.
    const failed = t.mark();
    a.event('a1', { type: 'state', state: 'error' });
    expect(t.since(failed)).toEqual([
      { type: 'agentToolsClear', id },
      { type: 'agentStatus', id, status: 'waiting', awaitingInput: true },
    ]);
  });

  it('replaying a welcome after reconnect does not duplicate agents', () => {
    const t = setup();
    t.rooms.add({ hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    const first = t.connect('vps-a');
    first.welcome([
      summary('working', { state: 'working' }),
      summary('asking', { state: 'waiting', pending: [request('r1', 'permission', 'Edit', 'toolu_e', { file_path: '/home/app-x/a.ts' })] }),
      summary('question', { state: 'waiting', pending: [request('q1', 'question', 'AskUserQuestion', 'toolu_q')] }),
      summary('finishing', { state: 'working' }),
      summary('resting'),
      summary('gone'),
    ]);
    first.event('working', assistant([toolUse('toolu_w', 'Bash', { command: 'npm test' })]));
    first.event('finishing', assistant([toolUse('toolu_f', 'Read', { file_path: '/home/app-x/b.ts' })]));
    const names = ['working', 'asking', 'question', 'finishing', 'resting'];
    const ids = Object.fromEntries([...names, 'gone'].map((n) => [n, t.idOf('vps-a', n)]));
    expect(t.store.size).toBe(6);

    // The connection drops; the HostManager reports it, then attaches the next client before its welcome.
    t.bridge.hostOffline('vps-a');
    const second = t.connect('vps-a');
    expect(first.listenerCount()).toBe(0); // the old client's subscriptions are gone
    const back = t.mark();
    const nowOnTheService = [
      summary('working', { state: 'working' }),
      summary('asking', { state: 'waiting', pending: [request('r1', 'permission', 'Edit', 'toolu_e', { file_path: '/home/app-x/a.ts' })] }),
      summary('question', { state: 'waiting', pending: [request('q1', 'question', 'AskUserQuestion', 'toolu_q')] }),
      summary('finishing'),
      summary('resting'),
      summary('started-meanwhile', { state: 'working' }),
      // 'gone' was closed while the app was away
    ];
    second.welcome(nowOnTheService);
    // What 'finishing' did during the drop comes right after the welcome.
    second.event('finishing', toolResult('toolu_f'));
    second.event('finishing', turnEnd);
    second.event('finishing', { type: 'state', state: 'idle' });
    // A late event of the old client is not applied.
    first.event('resting', { type: 'state', state: 'working' });

    // No character twice: the kept ones keep their ids, the new one appears once, the closed one leaves once.
    expect(t.since(back).filter((m) => m.type === 'agentCreated').map((m) => m.id))
      .toEqual([t.idOf('vps-a', 'started-meanwhile')]);
    expect(t.since(back).filter((m) => m.type === 'agentClosed')).toEqual([{ type: 'agentClosed', id: ids.gone }]);
    expect(t.store.size).toBe(6);
    for (const name of names) expect(t.idOf('vps-a', name)).toBe(ids[name]);
    expect(t.bridge.officeIdOf({ hostAlias: 'vps-a', agentId: 'gone' })).toBeNull();

    // Each one back in the right state: working, asking for permission, waiting for an answer, done.
    expect(t.store.get(ids.working!)).toMatchObject({ isWaiting: false, turnActive: true });
    expect(t.statuses(ids.working!).at(-1)).toEqual({ type: 'agentStatus', id: ids.working, status: 'active' });
    expect(t.store.get(ids.asking!)).toMatchObject({ permissionSent: true });
    expect(t.since(back)).toContainEqual({ type: 'agentToolPermission', id: ids.asking });
    expect(t.statuses(ids.question!).at(-1)).toEqual({ type: 'agentStatus', id: ids.question, status: 'waiting', awaitingInput: true });
    expect(t.store.get(ids.finishing!)).toMatchObject({ isWaiting: true, turnActive: false });
    expect(t.statuses(ids.finishing!).at(-1)).toEqual({ type: 'agentStatus', id: ids.finishing, status: 'waiting' });
    expect(t.store.get(ids.finishing!)!.activeToolIds.size).toBe(0);
    expect(t.store.get(ids.resting!)).toMatchObject({ isWaiting: true, turnActive: false });
    // The permission bubble survives a page reload too.
    const replay: Msg[] = [];
    resendAgentActivity((m) => replay.push(m), t.store);
    expect(replay).toContainEqual({
      type: 'agentToolStart', id: ids.asking, toolId: 'toolu_e', status: 'Editando a.ts', toolName: 'Edit', permissionActive: true,
    });

    // The same welcome once more (a reconnect with nothing new): nothing changes in the office.
    const again = t.mark();
    t.connect('vps-a').welcome(nowOnTheService);
    expect(t.since(again)).toEqual([]);
    expect(t.store.size).toBe(6);
  });

  it('closing from the office closes the remote agent once', async () => {
    const t = setup();
    const a = t.connect('vps-a');
    a.welcome([summary('a1'), summary('a2')]);
    const id = t.idOf('vps-a', 'a1');

    // The office's closeAgent reaches the bridge through the seam; a double click sends one close.
    const context = { store: t.store, privileged: true, cache: null, remote: t.remote() };
    handleClientMessage({ type: 'closeAgent', id }, () => {}, context);
    handleClientMessage({ type: 'closeAgent', id }, () => {}, context);
    await waitUntil(() => a.requests.length > 0);
    await t.bridge.close(id);
    expect(a.requests).toEqual([{ type: 'agent.close', agentId: 'a1' }]);
    expect(t.store.has(id)).toBe(true); // it stays until the service says it closed

    // The service closes it: a state event and a summary, one agentClosed.
    a.event('a1', { type: 'state', state: 'closed' });
    a.agent(summary('a1', { state: 'closed' }));
    t.connect('vps-a').welcome([summary('a2')]);
    expect(t.out.filter((m) => m.type === 'agentClosed')).toEqual([{ type: 'agentClosed', id }]);
    expect(t.store.has(id)).toBe(false);
    expect(t.bridge.keyOf(id)).toBeNull();
    expect(t.bridge.officeIdOf({ hostAlias: 'vps-a', agentId: 'a1' })).toBeNull();
    await expect(t.bridge.close(id)).rejects.toThrow(/não está mais no escritório/);

    // A close that failed can be tried again; an offline server refuses without sending.
    const other = t.idOf('vps-a', 'a2');
    const b = t.clients.get('vps-a')!;
    b.respond = () => {
      throw new Error('Sem conexão com o serviço.');
    };
    await expect(t.bridge.close(other)).rejects.toThrow('Sem conexão com o serviço.');
    b.respond = () => ({});
    await t.bridge.close(other);
    expect(b.requests).toEqual([{ type: 'agent.close', agentId: 'a2' }, { type: 'agent.close', agentId: 'a2' }]);
    t.clients.delete('vps-a');
    const offline = t.connect('vps-x'); // another server, unrelated
    offline.welcome([summary('x1')]);
    t.clients.delete('vps-x');
    await expect(t.bridge.close(t.idOf('vps-x', 'x1'))).rejects.toThrow(/vps-x está desconectado/);
    expect(offline.requests).toEqual([]);
  });

  it('host offline marks its agents idle without removing them', () => {
    const t = setup();
    const a = t.connect('vps-a');
    a.welcome([
      summary('a1', { state: 'working' }),
      summary('a2', { state: 'waiting', pending: [request('r1', 'permission', 'Edit', 'toolu_e')] }),
    ]);
    a.event('a1', assistant([toolUse('toolu_1', 'Bash', { command: 'npm test' })]));
    const b = t.connect('vps-b');
    b.welcome([summary('b1', { state: 'working' })]);
    const a1 = t.idOf('vps-a', 'a1');
    const a2 = t.idOf('vps-a', 'a2');
    const b1 = t.idOf('vps-b', 'b1');

    const offline = t.mark();
    t.bridge.hostOffline('vps-a');
    expect(t.since(offline)).toEqual([
      { type: 'agentToolsClear', id: a1 },
      { type: 'agentStatus', id: a1, status: 'waiting' },
      { type: 'agentToolsClear', id: a2 },
      { type: 'agentStatus', id: a2, status: 'waiting' },
    ]);
    expect(t.store.size).toBe(3);
    for (const id of [a1, a2]) {
      const agent = t.store.get(id)!;
      expect(agent).toMatchObject({ isWaiting: true, turnActive: false, permissionSent: false });
      expect(agent.activeToolIds.size).toBe(0);
    }
    expect(t.store.get(b1)).toMatchObject({ isWaiting: false, turnActive: true }); // the other server's agents go on
    expect(t.bridge.keyOf(a1)).toEqual({ hostAlias: 'vps-a', agentId: 'a1' }); // the chat still knows who it is

    // Every state of the reconnect (connecting, installing…) reports offline again: nothing more happens.
    const repeated = t.mark();
    t.bridge.hostOffline('vps-a');
    t.bridge.hostOffline('vps-a');
    t.bridge.hostOffline('never-seen');
    expect(t.since(repeated)).toEqual([]);
  });

  it('keeps the last summary of each agent for the chat header', async () => {
    const t = setup();
    const room = t.rooms.add({ hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    const key = { hostAlias: 'vps-a', agentId: 'a1' };
    expect(t.bridge.summaryOf(key)).toBeNull();

    const a = t.connect('vps-a');
    a.welcome([summary('a1', { state: 'working' }), summary('a2')]);
    t.connect('vps-b').welcome([summary('a1', { cwd: '/srv/b', state: 'sleeping' })]);
    expect(t.bridge.summaryOf(key)).toEqual(summary('a1', { state: 'working' }));
    expect(t.bridge.summaryOf({ hostAlias: 'vps-b', agentId: 'a1' })).toMatchObject({ cwd: '/srv/b', state: 'sleeping' });

    // agent_updated replaces it (an idle agent sends nothing else, so this is what the chat opens with).
    a.agent(summary('a1', { state: 'idle', lastSeq: 9 }));
    expect(t.bridge.summaryOf(key)).toMatchObject({ state: 'idle', lastSeq: 9 });
    // Offline keeps the last one known.
    t.bridge.hostOffline('vps-a');
    expect(t.bridge.summaryOf(key)).toMatchObject({ state: 'idle', lastSeq: 9 });

    // A launched agent has its summary from the agent.create response.
    a.respond = (req) => (req.type === 'agent.create' ? summary('a9', { name: req.name, cwd: req.cwd }) : {});
    await t.bridge.launch(`room://${room.roomId}`, undefined);
    expect(t.bridge.summaryOf({ hostAlias: 'vps-a', agentId: 'a9' })).toMatchObject({ name: 'App X #1', cwd: '/home/app-x' });

    // Closed, or gone from the next welcome: no summary.
    a.agent(summary('a2', { state: 'closed' }));
    expect(t.bridge.summaryOf({ hostAlias: 'vps-a', agentId: 'a2' })).toBeNull();
    t.connect('vps-a').welcome([summary('a9', { name: 'App X #1', cwd: '/home/app-x' })]);
    expect(t.bridge.summaryOf(key)).toBeNull();
    expect(t.bridge.summaryOf({ hostAlias: 'vps-a', agentId: 'a9' })).not.toBeNull();
  });

  it('launch creates the remote agent with the room cwd and default model and mode', async () => {
    const t = setup();
    const room = t.rooms.add({ hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    const a = t.connect('vps-a');
    a.welcome([summary('a1', { name: 'App X #1' })]);
    // Like the service: the new agent's summary goes out before the response.
    a.respond = (req) => {
      if (req.type !== 'agent.create') return {};
      const created = summary('a9', { name: req.name, cwd: req.cwd, model: req.model, permissionMode: req.permissionMode });
      a.agent(created);
      return created;
    };

    await t.bridge.launch(`room://${room.roomId}`, 3);
    expect(a.requests).toEqual([
      { type: 'agent.create', name: 'App X #2', cwd: '/home/app-x', model: 'default', permissionMode: 'default' },
    ]);
    const id = t.idOf('vps-a', 'a9');
    expect(t.out.filter((m) => m.type === 'agentCreated' && m.id === id)).toHaveLength(1);
    expect(t.store.get(id)).toMatchObject({ palette: 3, directoryName: 'App X', providerId: 'remote' });
    expect(t.launched).toEqual([[{ hostAlias: 'vps-a', agentId: 'a9' }, id]]);

    // The response may also come first: still one character, and the numbering goes on.
    a.respond = (req) => (req.type === 'agent.create' ? summary('a10', { name: req.name, cwd: req.cwd }) : {});
    await t.bridge.launch(`room://${room.roomId}`, undefined);
    expect(a.requests[1]).toMatchObject({ type: 'agent.create', name: 'App X #3' });
    const id10 = t.idOf('vps-a', 'a10');
    a.agent(summary('a10', { name: 'App X #3' }));
    expect(t.out.filter((m) => m.type === 'agentCreated' && m.id === id10)).toHaveLength(1);
    expect(t.launched.at(-1)).toEqual([{ hostAlias: 'vps-a', agentId: 'a10' }, id10]);

    // Refused before anything is sent: not a room, an unknown room, the room's server offline.
    await expect(t.bridge.launch('C:\\Users\\Ana\\projeto', 0)).rejects.toThrow(/sala/);
    await expect(t.bridge.launch('room://nope', 0)).rejects.toThrow(/Sala não encontrada/);
    t.clients.delete('vps-a');
    // The message says where to connect: the user did nothing wrong, the server just is not connected yet.
    await expect(t.bridge.launch(`room://${room.roomId}`, 0)).rejects.toThrow(
      `O servidor ${room.hostAlias} está desconectado. Abra "Salas" e clique em "Conectar".`,
    );
    expect(a.requests).toHaveLength(2);
  });

  it('a launch whose response times out still opens the chat when the agent arrives', async () => {
    const t = setup();
    const room = t.rooms.add({ hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    const a = t.connect('vps-a');
    a.welcome([]);
    a.respond = (req) => {
      if (req.type === 'agent.create') throw Object.assign(new Error('O serviço não respondeu a tempo.'), { code: 'timeout' });
      return {};
    };
    await expect(t.bridge.launch(`room://${room.roomId}`, 2)).rejects.toThrow('O serviço não respondeu a tempo.');
    expect(t.launched).toEqual([]);

    a.agent(summary('a4', { name: 'App X #1' }));
    const id = t.idOf('vps-a', 'a4');
    expect(t.store.get(id)).toMatchObject({ palette: 2, directoryName: 'App X' });
    expect(t.launched).toEqual([[{ hostAlias: 'vps-a', agentId: 'a4' }, id]]);
  });

  it('palette and seat survive a restart through agents-ui.json', () => {
    const dir = freshDir();
    const names = ['a1', 'a2', 'a3'];

    // First run: three agents appear; the page saves where each one sits, as the office does.
    const run1 = setup(dir);
    run1.rooms.add({ hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    run1.connect('vps-a').welcome(names.map((n) => summary(n)));
    const looks = names.map((n) => {
      const agent = run1.store.get(run1.idOf('vps-a', n))!;
      return { palette: agent.palette, repeat: agent.repeat };
    });
    const seats = Object.fromEntries(names.map((n, i) => [run1.idOf('vps-a', n), { ...looks[i], seatId: `seat-${i + 1}` }]));
    handleClientMessage({ type: 'saveAgentSeats', seats }, () => {}, { store: run1.store, privileged: true, cache: null });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'agents-ui.json'), 'utf-8'))).toEqual(
      Object.fromEntries(names.map((n, i) => [`vps-a/${n}`, { ...looks[i], seatId: `seat-${i + 1}` }])),
    );

    // The app restarts: a new store over the same files, and the agents come back in another order (other office ids).
    const run2 = setup(dir);
    run2.connect('vps-a').welcome([...names].reverse().map((n) => summary(n)));
    expect(run2.idOf('vps-a', 'a1')).not.toBe(run1.idOf('vps-a', 'a1'));
    for (const [i, n] of names.entries()) {
      const id = run2.idOf('vps-a', n);
      expect(run2.store.get(id)).toMatchObject({ ...looks[i], seatId: `seat-${i + 1}` });
      expect(run2.out).toContainEqual(expect.objectContaining({ type: 'agentCreated', id, ...looks[i], seatId: `seat-${i + 1}` }));
    }
    // A page that connects now gets each agent's own seat, although the office's seat file is keyed by office id.
    const sent: Msg[] = [];
    handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), { store: run2.store, privileged: true, cache: null });
    const existing = sent.find((m) => m.type === 'existingAgents') as { agentMeta: Record<number, unknown> };
    for (const [i, n] of names.entries()) {
      expect(existing.agentMeta[run2.idOf('vps-a', n)]).toEqual({ ...looks[i], seatId: `seat-${i + 1}` });
    }
    expect(run2.rooms.list()).toHaveLength(1); // the room came back too, no automatic duplicate
  });
  it('remembers the last event the user saw, on quit and when a chat opens', async () => {
    const dir = freshDir();
    const ui = () => JSON.parse(fs.readFileSync(path.join(dir, 'agents-ui.json'), 'utf-8')) as Record<string, unknown>;
    const said: AgentEvent = { type: 'user_message', text: 'oi', source: 'app' };

    const run1 = setup(dir);
    run1.rooms.add({ hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    const a = run1.connect('vps-a');
    a.welcome([summary('a1', { lastSeq: 3 }), summary('a2')]);
    const look = (n: string) => {
      const agent = run1.store.get(run1.idOf('vps-a', n))!;
      return { palette: agent.palette, repeat: agent.repeat };
    };
    a.event('a1', said); // seq 4
    a.event('a1', turnEnd); // seq 5

    // Opening a1's chat: everything up to now was seen; a2 was never opened.
    run1.bridge.markSeen({ hostAlias: 'vps-a', agentId: 'a1' });
    expect(ui()['vps-a/a1']).toEqual({ ...look('a1'), lastSeenSeq: 5 });
    expect(ui()['vps-a/a2']).toEqual(look('a2'));
    run1.bridge.markSeen({ hostAlias: 'vps-a', agentId: 'nobody' }); // unknown: nothing
    expect(Object.keys(ui())).toEqual(['vps-a/a1', 'vps-a/a2']);

    // A seat saved by the page keeps it.
    const id1 = run1.idOf('vps-a', 'a1');
    handleClientMessage({ type: 'saveAgentSeats', seats: { [id1]: { ...look('a1'), seatId: 'seat-9' } } }, () => {},
      { store: run1.store, privileged: true, cache: null });
    expect(ui()['vps-a/a1']).toEqual({ ...look('a1'), seatId: 'seat-9', lastSeenSeq: 5 });

    // Quitting: every agent of this run was seen up to its last event.
    a.event('a1', said); // seq 6
    a.event('a2', said); // seq 1
    run1.bridge.markAllSeen();
    expect(ui()['vps-a/a1']).toEqual({ ...look('a1'), seatId: 'seat-9', lastSeenSeq: 6 });
    expect(ui()['vps-a/a2']).toEqual({ ...look('a2'), lastSeenSeq: 1 });

    // Next start: the away summary starts from there, for the agents of connected servers only.
    const run2 = setup(dir);
    const b = run2.connect('vps-a');
    b.respond = (req) => (req.type === 'agent.history' ? { events: [], hasMore: false } : {});
    b.welcome([summary('a1', { lastSeq: 9 }), summary('a2', { lastSeq: 1, state: 'waiting' }), summary('a3', { lastSeq: 4 })]);
    const candidates = run2.bridge.awayCandidates();
    expect(candidates.map((c) => [c.summary.agentId, c.summary.lastSeq, c.lastSeenSeq])).toEqual([
      ['a1', 9, 6], ['a2', 1, 1], ['a3', 4, null],
    ]);
    await expect(candidates[0]!.history(null, 200)).resolves.toEqual({ events: [], hasMore: false });
    expect(b.requests).toEqual([{ type: 'agent.history', agentId: 'a1', beforeSeq: null, limit: 200 }]);
    expect(run2.store.get(run2.idOf('vps-a', 'a1'))).toMatchObject({ seatId: 'seat-9' }); // the look came back too
    // Nothing was marked as seen just by connecting.
    expect(ui()['vps-a/a1']).toMatchObject({ lastSeenSeq: 6 });
    run2.bridge.hostOffline('vps-a');
    expect(run2.bridge.awayCandidates()).toEqual([]);
  });
});
