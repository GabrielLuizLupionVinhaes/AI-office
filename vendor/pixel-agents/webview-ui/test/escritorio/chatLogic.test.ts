import { describe, expect, it, vi } from 'vitest';

import type { AgentKey, AgentSummary, EscritorioApi } from '../../src/escritorio/api.js';
import {
  applyChatFocus,
  chatHeader,
  followSummary,
  headerFor,
  openChatFor,
} from '../../src/escritorio/chatLogic.js';

describe('openChatFor', () => {
  it('devolve a chave do agente remoto', async () => {
    const api = {
      chat: { keyOf: async () => ({ hostAlias: 'vps', agentId: 'a1' }) },
    } as unknown as EscritorioApi;
    expect(await openChatFor(api, 7)).toEqual({
      hostAlias: 'vps',
      agentId: 'a1',
    });
  });
  it('agente sem chave (não remoto) não abre', async () => {
    const api = {
      chat: { keyOf: async () => null },
    } as unknown as EscritorioApi;
    expect(await openChatFor(api, 7)).toBeNull();
  });
  it('sem window.escritorio não abre', async () => {
    expect(await openChatFor(undefined, 7)).toBeNull();
  });
});

describe('applyChatFocus', () => {
  it('informa o foco ao abrir e null ao fechar', () => {
    const setFocused = vi.fn();
    const api = { chat: { setFocused } } as unknown as EscritorioApi;
    const key = { hostAlias: 'vps', agentId: 'a1' };
    const cleanup = applyChatFocus(api, key);
    expect(setFocused).toHaveBeenLastCalledWith(key);
    cleanup();
    expect(setFocused).toHaveBeenLastCalledWith(null);
  });
  it('sem chave não faz nada', () => {
    const setFocused = vi.fn();
    const api = { chat: { setFocused } } as unknown as EscritorioApi;
    applyChatFocus(api, null)();
    expect(setFocused).not.toHaveBeenCalled();
  });
});

describe('chatHeader', () => {
  const base = {
    name: 'app #1',
    hostAlias: 'vps',
    roomPath: '/srv/app',
    agentState: 'working',
  };
  it('mostra nome, sala e estado', () => {
    expect(chatHeader({ ...base, hostState: 'connected' })).toEqual({
      title: 'app #1',
      room: 'vps · /srv/app',
      status: 'trabalhando',
      offline: false,
    });
  });
  it('servidor fora do ar vira "servidor offline"', () => {
    const h = chatHeader({ ...base, hostState: 'reconnecting' });
    expect(h.offline).toBe(true);
    expect(h.status).toBe('servidor offline');
  });
});

const summary = (over: Partial<AgentSummary> = {}): AgentSummary => ({
  agentId: 'a1',
  name: 'Backend #1',
  cwd: '/srv/back',
  sessionId: null,
  model: 'default',
  permissionMode: 'default',
  state: 'working',
  pending: [],
  createdAt: '2026-11-23T00:00:00.000Z',
  lastActivityAt: '2026-11-23T00:00:00.000Z',
  lastSeq: 0,
  ...over,
});

describe('headerFor', () => {
  const key = { hostAlias: 'vps', agentId: 'a1' };
  const rooms = [
    { roomId: 'r1', hostAlias: 'vps', path: '/srv/front', name: 'Front' },
    { roomId: 'r2', hostAlias: 'vps', path: '/srv/back', name: 'Backend' },
    { roomId: 'r3', hostAlias: 'outro', path: '/srv/x', name: 'X' },
  ];
  it('sem resumo, sala e estado são "—" (nunca a primeira sala do servidor, nunca "parado")', () => {
    const h = headerFor({ officeAgentId: 7, key, summary: null, rooms, hostState: 'connected' });
    expect(h).toEqual({ title: 'Agente 7', room: 'vps · —', status: '—', offline: false });
  });
  it('com resumo, a sala da pasta do agente e o estado dele', () => {
    const h = headerFor({ officeAgentId: 7, key, summary: summary(), rooms, hostState: 'connected' });
    expect(h).toEqual({
      title: 'Backend #1',
      room: 'vps · /srv/back',
      status: 'trabalhando',
      offline: false,
    });
    const sub = headerFor({
      officeAgentId: 7,
      key,
      summary: summary({ cwd: '/srv/front/app', state: 'idle' }),
      rooms,
      hostState: 'connected',
    });
    expect(sub.room).toBe('vps · /srv/front');
    expect(sub.status).toBe('parado');
    // Uma pasta sem sala mostra a própria pasta.
    expect(
      headerFor({ officeAgentId: 7, key, summary: summary({ cwd: '/opt/z' }), rooms, hostState: 'connected' }).room,
    ).toBe('vps · /opt/z');
  });
  it('servidor fora do ar continua "servidor offline"', () => {
    const h = headerFor({ officeAgentId: 7, key, summary: null, rooms, hostState: 'reconnecting' });
    expect(h.status).toBe('servidor offline');
    expect(h.offline).toBe(true);
  });
});

describe('followSummary', () => {
  const key = { hostAlias: 'vps', agentId: 'a1' };
  function fakeApi(answer: Promise<AgentSummary | null>) {
    const listeners = new Set<(k: AgentKey, s: AgentSummary) => void>();
    const summaryOf = vi.fn(() => answer);
    const api = {
      chat: {
        summaryOf,
        onAgentSummary: (fn: (k: AgentKey, s: AgentSummary) => void) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      },
    } as unknown as EscritorioApi;
    const push = (k: AgentKey, s: AgentSummary) => {
      for (const fn of [...listeners]) fn(k, s);
    };
    return { api, summaryOf, push, listeners };
  }

  it('ao abrir, pede ao app o último resumo do agente', async () => {
    const { api, summaryOf } = fakeApi(Promise.resolve(summary({ state: 'idle' })));
    const seen: AgentSummary[] = [];
    followSummary(api, key, (s) => seen.push(s));
    await new Promise((r) => setTimeout(r, 0));
    expect(summaryOf).toHaveBeenCalledWith(key);
    expect(seen).toEqual([summary({ state: 'idle' })]);
  });

  it('um resumo ao vivo que chega antes vale mais que a resposta', async () => {
    let resolve: (s: AgentSummary | null) => void = () => {};
    const { api, push } = fakeApi(new Promise((r) => (resolve = r)));
    const seen: string[] = [];
    followSummary(api, key, (s) => seen.push(s.state));
    push({ hostAlias: 'outro', agentId: 'a1' }, summary({ state: 'error' })); // outro servidor: ignorado
    push(key, summary({ state: 'waiting' }));
    resolve(summary({ state: 'idle' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual(['waiting']);
  });

  it('depois de fechar nada mais chega; sem resumo ou com erro, nada muda', async () => {
    const { api, push, listeners } = fakeApi(Promise.resolve(summary()));
    const seen: string[] = [];
    const stop = followSummary(api, key, (s) => seen.push(s.state));
    stop();
    push(key, summary({ state: 'idle' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([]);
    expect(listeners.size).toBe(0);

    const none = fakeApi(Promise.resolve(null));
    followSummary(none.api, key, (s) => seen.push(s.state));
    const failing = fakeApi(Promise.reject(new Error('Origem não permitida.')));
    followSummary(failing.api, key, (s) => seen.push(s.state));
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([]);
    expect(followSummary(undefined, key, () => {})).toBeTypeOf('function');
  });
});
