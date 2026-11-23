import { describe, expect, it, vi } from 'vitest';

import type { EscritorioApi } from '../../src/escritorio/api.js';
import { applyChatFocus, chatHeader, openChatFor } from '../../src/escritorio/chatLogic.js';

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
