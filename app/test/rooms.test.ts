import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RoomStore } from '../src/main/rooms.js';

describe('RoomStore', () => {
  let tmp: string;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-rooms-'));
  });

  afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('add/list/remove persist', () => {
    const file = path.join(tmp, 'persist', 'escritorio-ia', 'rooms.json'); // the folder does not exist yet
    const rooms = new RoomStore(file);
    expect(rooms.list()).toEqual([]);

    const appX = rooms.add({ hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    const api = rooms.add({ hostAlias: 'vps-b', path: '/srv/api/', name: 'API' });
    expect(appX).toEqual({ roomId: expect.any(String), hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    expect(api.path).toBe('/srv/api'); // stored without the trailing slash
    expect(appX.roomId).not.toBe(api.roomId);

    // A fresh store over the same file sees the same rooms.
    const reopened = new RoomStore(file);
    expect(reopened.list()).toEqual([appX, api]);
    expect(reopened.get(api.roomId)).toEqual(api);
    expect(reopened.get('nope')).toBeUndefined();
    expect(reopened.findByHostPath('vps-b', '/srv/api')).toEqual(api);
    expect(reopened.findByHostPath('vps-b', '/srv/api/')).toEqual(api);
    expect(reopened.findByHostPath('vps-a', '/srv/api')).toBeUndefined();

    // One room per folder of a server; the name defaults to the folder's last segment.
    expect(() => reopened.add({ hostAlias: 'vps-a', path: '/home/app-x/', name: 'Outra' })).toThrow(/Já existe uma sala/);
    expect(() => reopened.add({ hostAlias: '', path: '/x', name: 'x' })).toThrow();
    const appY = reopened.add({ hostAlias: 'vps-a', path: '/home/app-y', name: '  ' });
    expect(appY.name).toBe('app-y');

    reopened.remove(appX.roomId);
    reopened.remove('nope'); // unknown ids are ignored
    expect(new RoomStore(file).list()).toEqual([api, appY]);

    // list() hands out copies: changing one does not change the store.
    reopened.list()[0]!.name = 'mudado';
    expect(reopened.get(api.roomId)?.name).toBe('API');
  });

  it('toDirectories uses room:// paths and source host', () => {
    const rooms = new RoomStore(path.join(tmp, 'directories.json'));
    const backend = rooms.add({ hostAlias: 'vps-a', path: '/home/backend', name: 'Backend' });
    const site = rooms.add({ hostAlias: 'vps-b', path: '/var/www/site', name: 'Site' });
    expect(rooms.toDirectories()).toEqual([
      { name: 'Backend', path: `room://${backend.roomId}`, source: 'host' },
      { name: 'Site', path: `room://${site.roomId}`, source: 'host' },
    ]);
  });

  it('starts empty from a missing or damaged file', () => {
    const damaged = path.join(tmp, 'damaged.json');
    fs.writeFileSync(damaged, '{ not json');
    expect(new RoomStore(damaged).list()).toEqual([]);
    expect(new RoomStore(path.join(tmp, 'missing.json')).list()).toEqual([]);
  });
});
