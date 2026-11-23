// @vitest-environment happy-dom
import type { AgentSummary } from '@escritorio-ia/protocol';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentKey, EscritorioApi } from '../../src/escritorio/api.js';
import {
  ConversationNameTag,
  NAME_TAG_MAX,
  nameTagText,
  useConversationNames,
} from '../../src/escritorio/conversationNames.js';

const summary = (agentId: string, name: string): AgentSummary => ({
  agentId, name, cwd: '/srv', sessionId: null, model: 'default', permissionMode: 'default', state: 'idle',
  pending: [], createdAt: '', lastActivityAt: '', lastSeq: 0,
});

/** Office ids 1 and 2 are remote agents (a1, a2 on vps); 3 is not one of ours. */
function fakeApi(names: Record<string, string> = { a1: 'Campanhas', a2: 'Relatórios' }) {
  const summaryFns = new Set<(k: AgentKey, s: AgentSummary) => void>();
  const keys: Record<number, AgentKey> = { 1: { hostAlias: 'vps', agentId: 'a1' }, 2: { hostAlias: 'vps', agentId: 'a2' } };
  const keyOf = vi.fn(async (id: number) => keys[id] ?? null);
  const api = {
    chat: {
      keyOf,
      summaryOf: vi.fn(async (k: AgentKey) => (names[k.agentId] ? summary(k.agentId, names[k.agentId]!) : null)),
      onAgentSummary: (fn: (k: AgentKey, s: AgentSummary) => void) => {
        summaryFns.add(fn);
        return () => summaryFns.delete(fn);
      },
    },
  } as unknown as EscritorioApi;
  return {
    api,
    keyOf,
    push(k: AgentKey, s: AgentSummary) {
      for (const fn of summaryFns) fn(k, s);
    },
  };
}

afterEach(() => {
  cleanup();
  delete window.escritorio;
});

describe('useConversationNames', () => {
  it('gives each remote character the name of its conversation', async () => {
    window.escritorio = fakeApi().api;
    const { result } = renderHook(() => useConversationNames([1, 2, 3]));
    await waitFor(() => expect(result.current).toEqual({ 1: 'Campanhas', 2: 'Relatórios' }));
  });

  it('follows a rename (the summary the app forwards) and forgets characters that left', async () => {
    const fake = fakeApi();
    window.escritorio = fake.api;
    const { result, rerender } = renderHook(({ ids }) => useConversationNames(ids), { initialProps: { ids: [1, 2] } });
    await waitFor(() => expect(result.current[1]).toBe('Campanhas'));

    act(() => fake.push({ hostAlias: 'vps', agentId: 'a1' }, summary('a1', 'Campanhas de Natal')));
    expect(result.current[1]).toBe('Campanhas de Natal');
    // Another server's agent with the same id is not this character.
    act(() => fake.push({ hostAlias: 'outro', agentId: 'a1' }, summary('a1', 'Outro')));
    expect(result.current[1]).toBe('Campanhas de Natal');

    rerender({ ids: [1] });
    await waitFor(() => expect(result.current).toEqual({ 1: 'Campanhas de Natal' }));
    expect(fake.keyOf).toHaveBeenCalledTimes(2); // each character is looked up once
  });

  it('outside the app (no window.escritorio) there are no names', () => {
    const { result } = renderHook(() => useConversationNames([1, 2]));
    expect(result.current).toEqual({});
  });
});

describe('nameTagText / ConversationNameTag', () => {
  it('cuts long names with an ellipsis', () => {
    expect(nameTagText('Campanhas')).toBe('Campanhas');
    const long = 'Uma conversa com um nome realmente comprido demais';
    expect([...nameTagText(long)]).toHaveLength(NAME_TAG_MAX);
    expect(nameTagText(long).endsWith('…')).toBe(true);
  });

  it('draws the tag above the head (the full name is in the hover panel)', () => {
    const name = 'Uma conversa com um nome realmente comprido demais';
    const { getByTestId } = render(<ConversationNameTag name={name} left={100} bottom={50} />);
    const tag = getByTestId('agent-name-tag');
    expect(tag.textContent).toBe(nameTagText(name));
    expect(tag.getAttribute('title')).toBeNull();
    expect(tag.style.left).toBe('100px');
    expect(tag.style.top).toBe('50px');
  });
});
