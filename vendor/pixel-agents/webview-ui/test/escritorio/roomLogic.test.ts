import { describe, expect, it, vi } from 'vitest';

import type { DirListing, EscritorioApi } from '../../src/escritorio/api.js';
import {
  browserEntries,
  defaultRoomName,
  loadStartListing,
  saveRoom,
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
