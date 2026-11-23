// @vitest-environment happy-dom
import type { AgentEvent, AgentSummary, ClientRequest, EventEnvelope, HostInfo } from '@escritorio-ia/protocol';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentKey, EscritorioApi, HostView } from '../../src/escritorio/api.js';
import { clearHostInfoCache, useAgentChat } from '../../src/escritorio/chat/useAgentChat.js';

const KEY: AgentKey = { hostAlias: 'vps', agentId: 'a1' };
const env = (seq: number, event: AgentEvent, agentId = 'a1'): EventEnvelope => ({ agentId, seq, at: seq, event });
const userMsg = (text: string): AgentEvent => ({ type: 'user_message', text, source: 'app' });

const HOST_INFO: HostInfo = {
  hostname: 'vps',
  user: 'dev',
  isRoot: false,
  serviceVersion: '0.1.0',
  protocolVersion: 1,
  sdkVersion: '1.0.0',
  claudeCodeVersion: null,
  subscriptionType: null,
  models: [{ value: 'claude-opus-5-5', displayName: 'Opus', supportsAutoMode: true }],
  permissionModes: ['default', 'acceptEdits', 'plan', 'auto'],
};

const summary = (over: Partial<AgentSummary> = {}): AgentSummary => ({
  agentId: 'a1',
  name: 'app',
  cwd: '/srv/app',
  sessionId: null,
  model: 'claude-opus-5-5',
  permissionMode: 'default',
  state: 'idle',
  pending: [],
  createdAt: '2026-11-23T00:00:00Z',
  lastActivityAt: '2026-11-23T00:00:00Z',
  lastSeq: 0,
  ...over,
});

type Handler = (key: AgentKey, request: ClientRequest) => unknown;

/** Um `window.escritorio` falso: os pedidos passam por `handler`; eventos, resumos e resync são disparados à mão. */
function fakeApi(handler: Handler, firstSummary: AgentSummary | null = null) {
  const subs = new Set<{ key: AgentKey; fn: (e: EventEnvelope) => void }>();
  const hostFns = new Set<(h: HostView[]) => void>();
  const summaryFns = new Set<(k: AgentKey, s: AgentSummary) => void>();
  const resyncFns = new Set<(k: AgentKey) => void>();
  const request = vi.fn(async (key: AgentKey, req: ClientRequest) => handler(key, req));
  const api = {
    hosts: {
      list: async () => [],
      connect: async () => {},
      disconnect: async () => {},
      onChange: (fn: (h: HostView[]) => void) => {
        hostFns.add(fn);
        return () => hostFns.delete(fn);
      },
    },
    rooms: {
      list: async () => [],
      add: async () => {
        throw new Error('não usado');
      },
      remove: async () => {},
      listDirs: async () => {
        throw new Error('não usado');
      },
    },
    chat: {
      keyOf: async () => null,
      summaryOf: vi.fn(async () => firstSummary),
      request,
      subscribe: (key: AgentKey, fn: (e: EventEnvelope) => void) => {
        const sub = { key, fn };
        subs.add(sub);
        return () => subs.delete(sub);
      },
      onAgentSummary: (fn: (k: AgentKey, s: AgentSummary) => void) => {
        summaryFns.add(fn);
        return () => summaryFns.delete(fn);
      },
      onResync: (fn: (k: AgentKey) => void) => {
        resyncFns.add(fn);
        return () => resyncFns.delete(fn);
      },
      setFocused: () => {},
    },
    onOpenChat: () => () => {},
  } as unknown as EscritorioApi;
  return {
    api,
    request,
    emit(e: EventEnvelope, key: AgentKey = KEY) {
      for (const s of subs) if (s.key.hostAlias === key.hostAlias && s.key.agentId === key.agentId) s.fn(e);
    },
    resync(key: AgentKey) {
      for (const fn of resyncFns) fn(key);
    },
    pushSummary(key: AgentKey, s: AgentSummary) {
      for (const fn of summaryFns) fn(key, s);
    },
    /** O servidor `vps` conectado com esta versão do serviço (como o `hosts.onChange` do app). */
    serviceVersion(version: string) {
      const view: HostView = {
        alias: 'vps', hostName: null, user: null, inUse: true, rememberedPassword: false, keyAuth: false,
        status: { state: 'connected', message: null, deferredUpdate: false, serviceVersion: version },
      };
      for (const fn of hostFns) fn([view]);
    },
    historyCalls: () =>
      request.mock.calls.filter(([, r]) => r.type === 'agent.history').map(([k, r]) => ({ key: k, request: r })),
    hostInfoCalls: () => request.mock.calls.filter(([, r]) => r.type === 'host.info').map(([k]) => k.hostAlias),
  };
}

function pages(byBefore: Record<string, { events: EventEnvelope[]; hasMore: boolean }>): Handler {
  return (_key, req) => {
    if (req.type === 'host.info') return HOST_INFO;
    if (req.type === 'agent.history') {
      const page = byBefore[String(req.beforeSeq)];
      if (!page) throw new Error(`página inesperada: ${req.beforeSeq}`);
      return page;
    }
    return {};
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useAgentChat', () => {
  beforeEach(() => clearHostInfoCache());
  afterEach(() => {
    cleanup();
    delete window.escritorio;
  });

  it('loads the first history page, the summary and live events', async () => {
    const fake = fakeApi(
      pages({ null: { events: [env(1, userMsg('oi')), env(2, { type: 'state', state: 'working' })], hasMore: false } }),
      summary({ state: 'working', permissionMode: 'plan', lastSeq: 2 }),
    );
    window.escritorio = fake.api;
    const { result } = renderHook(() => useAgentChat(KEY));

    await waitFor(() => expect(result.current.state.items).toHaveLength(1));
    expect(fake.historyCalls()).toEqual([
      { key: KEY, request: { type: 'agent.history', agentId: 'a1', beforeSeq: null, limit: 200 } },
    ]);
    expect(fake.api.chat.summaryOf).toHaveBeenCalledWith(KEY);
    await waitFor(() => expect(result.current.state).toMatchObject({ state: 'working', mode: 'plan', model: 'claude-opus-5-5' }));
    await waitFor(() => expect(result.current.hostInfo).toEqual(HOST_INFO));

    act(() => fake.emit(env(3, { type: 'assistant_delta', messageId: 'm1', text: 'Olá' })));
    act(() => fake.emit(env(3, { type: 'assistant_delta', messageId: 'm1', text: 'Olá' }))); // repetido
    act(() => fake.emit(env(4, userMsg('de outro agente'), 'a2'), { hostAlias: 'vps', agentId: 'a2' }));
    expect(result.current.state.items.map((i) => i.kind)).toEqual(['user', 'assistant']);
    expect(result.current.state.lastSeq).toBe(3);

    // Resumos novos deste agente seguem valendo; os de outros agentes não.
    act(() => fake.pushSummary(KEY, summary({ state: 'waiting', lastSeq: 5 })));
    act(() => fake.pushSummary({ hostAlias: 'vps', agentId: 'a2' }, summary({ agentId: 'a2', state: 'error', lastSeq: 9 })));
    expect(result.current.state.state).toBe('waiting');
  });

  it('loadOlder asks for the page before the first loaded event', async () => {
    const fake = fakeApi(
      pages({
        null: { events: [env(201, userMsg('nova'))], hasMore: true },
        201: { events: [env(200, userMsg('velha'))], hasMore: false },
      }),
    );
    window.escritorio = fake.api;
    const { result } = renderHook(() => useAgentChat(KEY));
    await waitFor(() => expect(result.current.state.firstSeq).toBe(201));
    expect(result.current.state.hasMoreHistory).toBe(true);

    await act(() => result.current.loadOlder());
    expect(fake.historyCalls().at(-1)!.request).toEqual({ type: 'agent.history', agentId: 'a1', beforeSeq: 201, limit: 200 });
    expect(result.current.state.items.map((i) => (i.kind === 'user' ? i.text : i.kind))).toEqual(['velha', 'nova']);
    expect(result.current.state.hasMoreHistory).toBe(false);

    await act(() => result.current.loadOlder()); // nada mais antes: não pede de novo
    expect(fake.historyCalls()).toHaveLength(2);
  });

  it('resync resets the chat and reloads the first page', async () => {
    let round = 0;
    const fake = fakeApi((_key, req) => {
      if (req.type === 'host.info') return HOST_INFO;
      round++;
      return round === 1
        ? { events: [env(1, userMsg('antes'))], hasMore: false }
        : { events: [env(1, userMsg('depois'))], hasMore: false };
    });
    window.escritorio = fake.api;
    const { result } = renderHook(() => useAgentChat(KEY));
    await waitFor(() => expect(result.current.state.items).toHaveLength(1));

    act(() => fake.resync({ hostAlias: 'vps', agentId: 'outro' })); // outro agente: nada muda
    expect(fake.historyCalls()).toHaveLength(1);

    act(() => fake.resync(KEY));
    await waitFor(() => expect(fake.historyCalls()).toHaveLength(2));
    expect(fake.historyCalls()[1]!.request).toMatchObject({ beforeSeq: null, limit: 200 });
    await waitFor(() =>
      expect(result.current.state.items).toEqual([expect.objectContaining({ kind: 'user', text: 'depois' })]),
    );
    expect(fake.api.chat.summaryOf).toHaveBeenCalledTimes(2);
  });

  it("commands send this agent's requests", async () => {
    const fake = fakeApi(pages({ null: { events: [], hasMore: false } }));
    window.escritorio = fake.api;
    const { result } = renderHook(() => useAgentChat(KEY));
    await waitFor(() => expect(result.current.state.hasMoreHistory).toBe(false));

    await act(async () => {
      await result.current.send('rode os testes');
      await result.current.interrupt();
      await result.current.setModel('claude-haiku-4-5');
      await result.current.setMode('acceptEdits');
      await result.current.setEffort('high');
      await result.current.setEffort(null);
      await result.current.rename('Campanhas');
      await result.current.respond('r1', { kind: 'allow', scope: 'session' });
    });
    const sent = fake.request.mock.calls
      .map(([k, r]) => [k, r] as const)
      .filter(([, r]) => r.type !== 'agent.history' && r.type !== 'host.info');
    expect(sent).toEqual([
      [KEY, { type: 'agent.send', agentId: 'a1', text: 'rode os testes' }],
      [KEY, { type: 'agent.interrupt', agentId: 'a1' }],
      [KEY, { type: 'agent.setModel', agentId: 'a1', model: 'claude-haiku-4-5' }],
      [KEY, { type: 'agent.setMode', agentId: 'a1', mode: 'acceptEdits' }],
      [KEY, { type: 'agent.setEffort', agentId: 'a1', effort: 'high' }],
      [KEY, { type: 'agent.setEffort', agentId: 'a1', effort: null }],
      [KEY, { type: 'agent.rename', agentId: 'a1', name: 'Campanhas' }],
      [KEY, { type: 'agent.respond', agentId: 'a1', requestId: 'r1', decision: { kind: 'allow', scope: 'session' } }],
    ]);
  });

  it('commands reject with the service message in pt-BR', async () => {
    const failures: unknown[] = [
      // O que a página recebe pelo contextBridge: um Error só com a mensagem (o `code` se perde).
      new Error('Agente não encontrado.'),
      new Error("Error invoking remote method 'chat:request': Error: O serviço não respondeu a tempo."),
      { message: 'Resposta recusada: not_found.' },
      undefined,
    ];
    const fake = fakeApi((_key, req) => {
      if (req.type === 'agent.history') return { events: [], hasMore: false };
      if (req.type === 'host.info') return HOST_INFO;
      throw failures.shift();
    });
    window.escritorio = fake.api;
    const { result } = renderHook(() => useAgentChat(KEY));
    await waitFor(() => expect(result.current.state.hasMoreHistory).toBe(false));

    await expect(result.current.send('x')).rejects.toThrow(/^Agente não encontrado\.$/);
    await expect(result.current.interrupt()).rejects.toThrow(/^O serviço não respondeu a tempo\.$/);
    await expect(result.current.respond('r1', { kind: 'deny', message: 'não' })).rejects.toThrow(
      /^Resposta recusada: not_found\.$/,
    );
    await expect(result.current.setModel('m')).rejects.toThrow(/^Falha na comunicação com o app\.$/);
  });

  it('commands without an open agent reject instead of doing nothing', async () => {
    window.escritorio = fakeApi(pages({})).api;
    const { result } = renderHook(() => useAgentChat(null));
    await expect(result.current.send('x')).rejects.toThrow('Nenhum agente aberto.');
    delete window.escritorio;
    const outside = renderHook(() => useAgentChat(KEY));
    await expect(outside.result.current.send('x')).rejects.toThrow('O chat só funciona dentro do app.');
  });

  it('reports history failures and loadOlder retries the first page', async () => {
    let fail = true;
    const fake = fakeApi((_key, req) => {
      if (req.type === 'host.info') return HOST_INFO;
      if (fail) throw new Error('vps: servidor não conectado.');
      return { events: [env(1, userMsg('oi'))], hasMore: false };
    });
    window.escritorio = fake.api;
    const { result } = renderHook(() => useAgentChat(KEY));
    await waitFor(() =>
      expect(result.current.loadError).toBe('Não foi possível carregar o histórico: vps: servidor não conectado.'),
    );
    expect(result.current.state.hasMoreHistory).toBe(true);

    fail = false;
    await act(() => result.current.loadOlder());
    expect(fake.historyCalls().at(-1)!.request).toMatchObject({ beforeSeq: null });
    expect(result.current.loadError).toBeNull();
    expect(result.current.state.items).toHaveLength(1);
  });

  it('caches host info per server', async () => {
    const fake = fakeApi(pages({ null: { events: [], hasMore: false } }));
    window.escritorio = fake.api;
    const a = renderHook(() => useAgentChat(KEY));
    const b = renderHook(() => useAgentChat({ hostAlias: 'vps', agentId: 'a2' }));
    const c = renderHook(() => useAgentChat({ hostAlias: 'outro', agentId: 'a3' }));
    await waitFor(() => expect(a.result.current.hostInfo).toEqual(HOST_INFO));
    await waitFor(() => expect(b.result.current.hostInfo).toEqual(HOST_INFO));
    await waitFor(() => expect(c.result.current.hostInfo).toEqual(HOST_INFO));
    expect(fake.hostInfoCalls().sort()).toEqual(['outro', 'vps']);
  });

  it('a new service version on the server reloads host info (the effort levels come with it)', async () => {
    let version = '0.1.0+old';
    const fake = fakeApi((_k, req) => {
      if (req.type === 'host.info') return { ...HOST_INFO, serviceVersion: version };
      return { events: [], hasMore: false };
    });
    window.escritorio = fake.api;
    const { result } = renderHook(() => useAgentChat(KEY));
    await waitFor(() => expect(result.current.hostInfo?.serviceVersion).toBe('0.1.0+old'));
    act(() => fake.serviceVersion('0.1.0+old')); // the same version: nothing to reload
    expect(fake.hostInfoCalls()).toHaveLength(1);

    version = '0.1.0+new'; // the update installed while the chat was open (or closed: the cache would be stale)
    act(() => fake.serviceVersion('0.1.0+new'));
    await waitFor(() => expect(result.current.hostInfo?.serviceVersion).toBe('0.1.0+new'));
    expect(fake.hostInfoCalls()).toHaveLength(2);

    // A chat opened later on the same server uses the fresh entry, not the old one.
    const other = renderHook(() => useAgentChat({ hostAlias: 'vps', agentId: 'a2' }));
    await waitFor(() => expect(other.result.current.hostInfo?.serviceVersion).toBe('0.1.0+new'));
  });

  it('a host info that keeps reporting another version is not reloaded in a loop', async () => {
    const fake = fakeApi((_k, req) => {
      if (req.type === 'host.info') return { ...HOST_INFO, serviceVersion: 'sempre-outra' };
      return { events: [], hasMore: false };
    });
    window.escritorio = fake.api;
    const { result } = renderHook(() => useAgentChat(KEY));
    await waitFor(() => expect(result.current.hostInfo).not.toBeNull());
    act(() => fake.serviceVersion('0.1.0+x'));
    await waitFor(() => expect(fake.hostInfoCalls()).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(fake.hostInfoCalls()).toHaveLength(2); // one reload per version seen, never more
  });

  it("switching agents drops the previous agent's late answers", async () => {
    const first = deferred<{ events: EventEnvelope[]; hasMore: boolean }>();
    const fake = fakeApi((key, req) => {
      if (req.type === 'host.info') return HOST_INFO;
      if (key.agentId === 'a1') return first.promise;
      return { events: [env(7, userMsg('do a2'), 'a2')], hasMore: false };
    });
    window.escritorio = fake.api;
    const { result, rerender } = renderHook(({ k }) => useAgentChat(k), { initialProps: { k: KEY } });
    rerender({ k: { hostAlias: 'vps', agentId: 'a2' } });
    await waitFor(() => expect(result.current.state.items).toHaveLength(1));

    await act(async () => first.resolve({ events: [env(1, userMsg('do a1'))], hasMore: false }));
    expect(result.current.state.items).toEqual([expect.objectContaining({ text: 'do a2' })]);
  });
});
