import { describe, expect, it, vi } from 'vitest';

import type { DirListing, EscritorioApi, HostView } from '../../src/escritorio/api.js';
import {
  browserEntries,
  connectRoomHost,
  roomConnectAction,
  createRoomModalController,
  defaultRoomName,
  isAbsoluteRemotePath,
  loadStartListing,
  openRoomForm,
  ROOM_HOST_PLACEHOLDER,
  roomHostStep,
  saveRoom,
  selectRoomHost,
  startCandidates,
} from '../../src/escritorio/roomLogic.js';

const listing = (path: string, parent: string | null, dirs: string[]): DirListing => ({
  path,
  parent,
  dirs: dirs.map((n) => ({ name: n, path: `${path === '/' ? '' : path}/${n}` })),
});

describe('defaultRoomName', () => {
  it('usa o último segmento da pasta', () => {
    expect(defaultRoomName('/home/ana/projeto')).toBe('projeto');
    expect(defaultRoomName('/home/ana/projeto/')).toBe('projeto');
    expect(defaultRoomName('/')).toBe('');
  });
});

describe('browserEntries', () => {
  it('põe o pai primeiro e só pastas', () => {
    expect(browserEntries(listing('/a', '/', ['x', 'y']))).toEqual([
      { label: '..', path: '/' },
      { label: 'x', path: '/a/x' },
      { label: 'y', path: '/a/y' },
    ]);
  });
  it('na raiz não há entrada para o pai', () => {
    expect(browserEntries(listing('/', null, ['a'])).map((e) => e.label)).toEqual(['a']);
  });
});

describe('startCandidates / loadStartListing', () => {
  it('tenta a pasta pessoal do usuário, depois /root e /', () => {
    expect(startCandidates('ana')).toEqual(['/home/ana', '/root', '/']);
    expect(startCandidates('root')).toEqual(['/root', '/']);
    expect(startCandidates(null)).toEqual(['/root', '/']);
  });
  it('usa o primeiro caminho que o serviço aceita', async () => {
    const listDirs = vi.fn(async (_a: string, p: string) => {
      if (p === '/home/ana') throw new Error('Pasta não encontrada.');
      return listing(p, null, []);
    });
    const r = await loadStartListing(listDirs, 'vps', 'ana');
    expect(r.path).toBe('/root');
    expect(listDirs).toHaveBeenCalledTimes(2);
  });
  it('propaga o erro se nenhum serve', async () => {
    const listDirs = vi.fn(async (): Promise<DirListing> => {
      throw new Error('Pasta não encontrada.');
    });
    await expect(loadStartListing(listDirs, 'vps', null)).rejects.toThrow();
  });
});

describe('saveRoom', () => {
  it('chama rooms.add com servidor, pasta e nome', async () => {
    const add = vi.fn(async (i) => ({ roomId: 'r1', ...i }));
    const api = { rooms: { add } } as unknown as EscritorioApi;
    const r = await saveRoom(api, { hostAlias: 'vps', path: '/srv/app', name: ' app ' });
    expect(add).toHaveBeenCalledWith({ hostAlias: 'vps', path: '/srv/app', name: 'app' });
    expect(r).toEqual({ ok: true });
  });
  it('mostra o erro em pt-BR', async () => {
    const api = {
      rooms: {
        add: async () => {
          throw new Error('Já existe uma sala com este nome.');
        },
      },
    } as unknown as EscritorioApi;
    expect(await saveRoom(api, { hostAlias: 'v', path: '/a', name: 'a' })).toEqual({
      ok: false,
      error: 'Já existe uma sala com este nome.',
    });
  });
  it('recusa nome ou pasta vazios sem chamar a API', async () => {
    const add = vi.fn();
    const api = { rooms: { add } } as unknown as EscritorioApi;
    const r = await saveRoom(api, { hostAlias: 'v', path: '', name: '' });
    expect(r.ok).toBe(false);
    expect(add).not.toHaveBeenCalled();
  });
});

describe('nova sala: nunca conecta sozinha (servidores compartilhados)', () => {
  const view = (
    alias: string,
    state: HostView['status']['state'],
    known: Partial<Pick<HostView, 'rememberedPassword' | 'keyAuth'>> = {},
  ): HostView => ({
    alias,
    hostName: null,
    user: null,
    inUse: false,
    rememberedPassword: false,
    keyAuth: false,
    ...known,
    status: { state, message: null, deferredUpdate: false, serviceVersion: null },
  });
  const hosts = [
    view('alfa', 'idle'),
    view('beta', 'error'),
    view('gama', 'needs_password'),
    view('delta', 'connected'),
    view('eps', 'connecting'),
    view('zeta', 'host_key_changed'),
  ];
  const fakeApi = () => {
    const connect = vi.fn(async () => {});
    return { api: { hosts: { connect } } as unknown as EscritorioApi, connect };
  };

  it('abre sem servidor escolhido ("Escolha um servidor")', () => {
    const form = openRoomForm();
    expect(form.alias).toBe('');
    expect(roomHostStep(hosts.find((h) => h.alias === form.alias))).toBe('choose');
    expect(ROOM_HOST_PLACEHOLDER).toBe('Escolha um servidor');
  });

  it('cada estado do servidor escolhido mostra um controle explícito', () => {
    expect(hosts.map((h) => roomHostStep(h))).toEqual([
      'connect',
      'connect',
      'password',
      'browse',
      'wait',
      'none',
    ]);
    expect(roomHostStep(view('x', 'auth_required'))).toBe('password');
    expect(roomHostStep(view('x', 'unsupported'))).toBe('connect');
  });

  it('abrir e trocar de servidor várias vezes chama hosts.connect zero vezes', async () => {
    const { api, connect } = fakeApi();
    const modal = createRoomModalController(api);
    let form = modal.open();
    expect(form.alias).toBe('');
    form = { ...form, path: '/srv/x', name: 'x', error: 'antigo' };
    // Como as setas num <select>: uma troca por servidor no caminho, de todo estado.
    for (const alias of ['alfa', 'beta', 'gama', 'delta', 'alfa', 'eps', 'zeta', 'alfa']) {
      form = modal.select(form, alias);
    }
    form = modal.open(); // reabrir também não conecta
    form = modal.select(form, 'alfa');
    await new Promise((r) => setTimeout(r, 0));
    expect(connect).toHaveBeenCalledTimes(0);
    expect(form).toEqual({ ...openRoomForm(), alias: 'alfa' });
    expect(selectRoomHost({ ...openRoomForm(), path: '/a', name: 'a', error: 'e' }, 'beta')).toEqual({
      ...openRoomForm(),
      alias: 'beta',
      name: 'a', // pasta e erro limpos; o nome digitado fica
    });
  });

  it('o botão Conectar de um servidor desconhecido pede a senha, sem nenhuma tentativa', async () => {
    const { api, connect } = fakeApi();
    expect(roomConnectAction(hosts[0])).toBe('password');
    expect(roomConnectAction(hosts[1])).toBe('password');
    await createRoomModalController(api).connect(hosts[0]);
    expect(connect).not.toHaveBeenCalled();
  });

  it('com senha lembrada ou login por chave antes, Conectar chama hosts.connect uma vez, sem senha', async () => {
    const { api, connect } = fakeApi();
    const remembered = view('alfa', 'idle', { rememberedPassword: true });
    const byKey = view('beta', 'error', { keyAuth: true });
    expect(roomConnectAction(remembered)).toBe('connect');
    expect(roomConnectAction(byKey)).toBe('connect');
    const modal = createRoomModalController(api);
    modal.select(modal.open(), 'alfa');
    await modal.connect(remembered);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledWith('alfa');
    // Fora de "Conectar" (sem servidor, precisa de senha, conectado, em andamento) o clique não conecta.
    for (const h of [undefined, hosts[2], hosts[3], hosts[4], hosts[5]]) await connectRoomHost(api, h);
    expect(connect).toHaveBeenCalledTimes(1);
    expect([undefined, hosts[3], hosts[4], hosts[5]].map((h) => roomConnectAction(h))).toEqual(['none', 'none', 'none', 'none']);
    expect(roomConnectAction(hosts[2])).toBe('password');
  });

  it('uma falha do connect não escapa do clique', async () => {
    const connect = vi.fn(async () => {
      throw new Error('O app está encerrando: não é possível conectar.');
    });
    const api = { hosts: { connect } } as unknown as EscritorioApi;
    await expect(connectRoomHost(api, view('beta', 'error', { rememberedPassword: true }))).resolves.toBeUndefined();
    expect(connect).toHaveBeenCalledTimes(1);
  });
});

describe('digitar caminho', () => {
  it('só aceita caminho absoluto (começa com /)', () => {
    expect(isAbsoluteRemotePath('/srv/app')).toBe(true);
    expect(isAbsoluteRemotePath('/')).toBe(true);
    for (const bad of ['', '   ', 'srv/app', '~/app', './app', '../app', 'C:\\app', '/a\u0000b']) {
      expect(isAbsoluteRemotePath(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('o caminho digitado preenche a pasta e o nome sugerido, sem conectar', async () => {
    const connect = vi.fn(async () => {});
    const api = { hosts: { connect } } as unknown as EscritorioApi;
    const modal = createRoomModalController(api);
    let form = modal.select(modal.open(), 'alfa');
    form = modal.typePath(form, ' /srv/app/ ');
    expect(form).toMatchObject({ alias: 'alfa', path: '/srv/app', name: 'app', error: null });
    // O nome digitado pelo usuário fica.
    form = modal.typePath({ ...form, name: 'meu', nameTouched: true }, '/srv/outro');
    expect(form).toMatchObject({ path: '/srv/outro', name: 'meu' });
    // Relativo: erro em pt-BR, a pasta anterior não muda.
    const bad = modal.typePath(form, 'srv/app');
    expect(bad).toMatchObject({ path: '/srv/outro', error: 'Digite um caminho absoluto, começando com /.' });
    await new Promise((r) => setTimeout(r, 0));
    expect(connect).toHaveBeenCalledTimes(0);
  });

  it('salvar recusa caminho relativo sem chamar a API', async () => {
    const add = vi.fn();
    const api = { rooms: { add } } as unknown as EscritorioApi;
    const r = await saveRoom(api, { hostAlias: 'v', path: 'srv/app', name: 'a' });
    expect(r).toEqual({ ok: false, error: 'Digite um caminho absoluto, começando com /.' });
    expect(add).not.toHaveBeenCalled();
  });
});
