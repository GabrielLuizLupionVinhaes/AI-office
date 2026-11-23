// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EscritorioApi, HostView, Room, SessionSummary } from '../../src/escritorio/api.js';
import { ConversationsModal } from '../../src/escritorio/ConversationsModal.js';
import { RoomsPanel } from '../../src/escritorio/RoomsPanel.js';

const NOW = Date.parse('2026-11-23T12:00:00.000Z');
const room: Room = { roomId: 'r1', hostAlias: 'vps-a', path: '/srv/api', name: 'API' };

const session = (n: number, ageMs: number, over: Partial<SessionSummary> = {}): SessionSummary => ({
  sessionId: `s-${n}`, title: `Conversa ${n}`, lastModified: NOW - ageMs, fileSize: 2048, gitBranch: 'main', ...over,
});

function host(alias: string, state: HostView['status']['state'], rememberedPassword = false): HostView {
  return {
    alias, hostName: null, user: null, inUse: true, rememberedPassword, keyAuth: false,
    status: { state, message: null, deferredUpdate: false, serviceVersion: null },
  };
}

function fakeApi(over: Partial<EscritorioApi['rooms']> = {}, hosts: HostView[] = [host('vps-a', 'connected')]) {
  const rooms = {
    list: vi.fn(async () => [room]),
    add: vi.fn(),
    remove: vi.fn(async () => {}),
    listDirs: vi.fn(),
    launch: vi.fn(async () => {}),
    listSessions: vi.fn(async () => ({ sessions: [], hasMore: false })),
    importSession: vi.fn(async () => {}),
    agentCounts: vi.fn(async () => ({ r1: 0 })),
    ...over,
  };
  const api = {
    rooms,
    hosts: { list: async () => hosts, onChange: () => () => {} },
  } as unknown as EscritorioApi;
  return { api, rooms };
}

afterEach(() => {
  cleanup();
  delete window.escritorio;
  vi.restoreAllMocks();
});

describe('ConversationsModal', () => {
  it('lists sessions with paging', async () => {
    const first = Array.from({ length: 30 }, (_, i) => session(i, (i + 20) * 60_000));
    const second = [session(30, 5 * 3600_000, { gitBranch: null, fileSize: null })];
    const listSessions = vi.fn()
      .mockResolvedValueOnce({ sessions: first, hasMore: true })
      .mockResolvedValueOnce({ sessions: second, hasMore: false });
    const { api } = fakeApi({ listSessions });
    window.escritorio = api;
    render(<ConversationsModal room={room} onClose={() => {}} now={() => NOW} />);

    expect(await screen.findByText('Conversa 0')).toBeTruthy();
    expect(listSessions).toHaveBeenCalledWith('r1', 0, 30);
    expect(screen.getAllByRole('listitem')).toHaveLength(30);
    expect(screen.getByText(/há 20 min/)).toBeTruthy();
    expect(screen.getAllByText(/main/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2 KB/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByText('Carregar mais'));
    expect(await screen.findByText('Conversa 30')).toBeTruthy();
    expect(listSessions).toHaveBeenLastCalledWith('r1', 30, 30);
    expect(screen.getAllByRole('listitem')).toHaveLength(31);
    expect(screen.queryByText('Carregar mais')).toBeNull();
  });

  it('defaults to a copy when the session changed in the last 10 minutes', async () => {
    const listSessions = vi.fn(async () => ({ sessions: [session(1, 3 * 60_000)], hasMore: false }));
    const { api, rooms } = fakeApi({ listSessions });
    window.escritorio = api;
    render(<ConversationsModal room={room} onClose={() => {}} now={() => NOW} />);

    fireEvent.click(await screen.findByText('Conversa 1'));
    expect(screen.getByText('Esta conversa mudou há pouco e pode estar aberta no VS Code.')).toBeTruthy();
    const copy = screen.getByRole('button', { name: 'Abrir uma cópia' });
    const keep = screen.getByRole('button', { name: 'Continuar a conversa' });
    expect(copy.getAttribute('data-default')).toBe('true');
    expect(keep.getAttribute('data-default')).toBe('false');
    // Both stay available.
    fireEvent.click(keep);
    await waitFor(() => expect(rooms.importSession).toHaveBeenCalledWith('r1', 's-1', false));
  });

  it('defaults to continue for older sessions', async () => {
    const listSessions = vi.fn(async () => ({ sessions: [session(2, 11 * 60_000)], hasMore: false }));
    const { api, rooms } = fakeApi({ listSessions });
    window.escritorio = api;
    const onClose = vi.fn();
    render(<ConversationsModal room={room} onClose={onClose} now={() => NOW} />);

    fireEvent.click(await screen.findByText('Conversa 2'));
    expect(screen.queryByText(/pode estar aberta no VS Code/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Continuar a conversa' }).getAttribute('data-default')).toBe('true');
    expect(screen.getByRole('button', { name: 'Abrir uma cópia' }).getAttribute('data-default')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Abrir uma cópia' }));
    await waitFor(() => expect(rooms.importSession).toHaveBeenCalledWith('r1', 's-2', true));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('shows the error text when the list fails', async () => {
    const { api } = fakeApi({ listSessions: vi.fn(async () => { throw new Error('r1: servidor não conectado.'); }) });
    window.escritorio = api;
    render(<ConversationsModal room={room} onClose={() => {}} now={() => NOW} />);
    expect((await screen.findByRole('alert')).textContent).toContain('servidor não conectado');
  });
});

describe('RoomsPanel', () => {
  it('lists rooms with the server state and launches an agent', async () => {
    const { api, rooms } = fakeApi();
    window.escritorio = api;
    const onConversations = vi.fn();
    render(<RoomsPanel isOpen onClose={() => {}} onConversations={onConversations} />);

    const row = (await screen.findByText(/API — vps-a · \/srv\/api/)).closest('li') as HTMLElement;
    expect(within(row).getByText('conectado')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Novo agente' }));
    await waitFor(() => expect(rooms.launch).toHaveBeenCalledWith('r1'));
    fireEvent.click(within(row).getByRole('button', { name: 'Conversas antigas' }));
    expect(onConversations).toHaveBeenCalledWith(room);
  });

  it('a room whose server is not connected offers Conectar and keeps the agent buttons off', async () => {
    const { api, rooms } = fakeApi({}, [host('vps-a', 'idle')]);
    window.escritorio = api;
    const onConnect = vi.fn();
    render(<RoomsPanel isOpen onClose={() => {}} onConversations={() => {}} onConnect={onConnect} />);

    const row = (await screen.findByText(/API — vps-a · \/srv\/api/)).closest('li') as HTMLElement;
    await waitFor(() => expect(within(row).getByText('desconectado')).toBeTruthy());
    const launch = within(row).getByRole('button', { name: 'Novo agente' });
    const conversations = within(row).getByRole('button', { name: 'Conversas antigas' });
    expect(launch.hasAttribute('disabled')).toBe(true);
    expect(conversations.hasAttribute('disabled')).toBe(true);
    expect(within(row).getByText('Conecte o servidor para criar agentes e abrir conversas antigas.')).toBeTruthy();
    fireEvent.click(launch);
    expect(rooms.launch).not.toHaveBeenCalled();

    fireEvent.click(within(row).getByRole('button', { name: 'Conectar' }));
    expect(onConnect).toHaveBeenCalledWith(expect.objectContaining({ alias: 'vps-a' }));
  });

  it('a connected room shows no Conectar button', async () => {
    const { api } = fakeApi();
    window.escritorio = api;
    render(<RoomsPanel isOpen onClose={() => {}} onConversations={() => {}} onConnect={() => {}} />);
    const row = (await screen.findByText(/API — vps-a · \/srv\/api/)).closest('li') as HTMLElement;
    await waitFor(() => expect(within(row).getByText('conectado')).toBeTruthy());
    expect(within(row).queryByRole('button', { name: 'Conectar' })).toBeNull();
  });

  it('removing a room with open agents is blocked', async () => {
    const { api, rooms } = fakeApi({ agentCounts: vi.fn(async () => ({ r1: 2 })) });
    window.escritorio = api;
    render(<RoomsPanel isOpen onClose={() => {}} onConversations={() => {}} />);

    const remove = await screen.findByRole('button', { name: 'Remover sala' });
    await waitFor(() => expect(remove.hasAttribute('disabled')).toBe(true));
    fireEvent.click(remove);
    expect(screen.queryByText(/Remover a sala/)).toBeNull();
    expect(rooms.remove).not.toHaveBeenCalled();
    expect(screen.getByText('Feche os 2 agentes desta sala para removê-la.')).toBeTruthy();
  });

  it('removes an empty room only after an inline confirmation', async () => {
    const { api, rooms } = fakeApi();
    window.escritorio = api;
    const confirm = vi.fn(() => true);
    window.confirm = confirm;
    render(<RoomsPanel isOpen onClose={() => {}} onConversations={() => {}} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Remover sala' }));
    expect(rooms.remove).not.toHaveBeenCalled();
    expect(screen.getByText('Remover a sala API?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(rooms.remove).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Remover sala' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }));
    await waitFor(() => expect(rooms.remove).toHaveBeenCalledWith('r1'));
    expect(confirm).not.toHaveBeenCalled();
  });
});
