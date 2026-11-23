import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { boot, readServiceBundle, type BootDeps } from '../src/main/boot.js';
import type { HostManager } from '../src/main/hosts.js';
import type { OfficeServer } from '../src/main/officeServer.js';
import type { RemoteBridge } from '../src/main/remoteBridge.js';
import type { RemoteLauncher } from '../../vendor/pixel-agents/server/src/types.js';

const cipher = { isAvailable: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => '' };

describe('boot', () => {
  let tmp: string;
  let distDir: string;
  let order: string[];
  let launcher: RemoteLauncher | null;
  let officeOpts: { staticDir: string; distRoot: string } | null;
  let autoConnects: number;
  let launches: Array<[string, number | undefined]>;
  let closes: number[];
  const store = { id: 'office-store' };

  function office(): OfficeServer {
    return {
      url: 'http://127.0.0.1:5000/?token=t', port: 5000, token: 't', store: store as never,
      close: async () => { order.push('office.close'); },
    };
  }

  function deps(smoke: boolean, overrides: Partial<BootDeps> = {}): BootDeps {
    return {
      env: { APPDATA: path.join(tmp, 'roaming'), LOCALAPPDATA: path.join(tmp, 'local') },
      homedir: tmp,
      distDir,
      smoke,
      cipher,
      nodeExe: 'C:\\electron\\electron.exe',
      runAsNode: true,
      startOffice: async (opts) => {
        order.push('office');
        launcher = opts.remote;
        officeOpts = { staticDir: opts.staticDir, distRoot: opts.distRoot };
        expect(opts.paths.roomsFile).toBe(path.join(tmp, 'roaming', 'escritorio-ia', 'rooms.json'));
        return office();
      },
      createBridge: (bridgeDeps) => {
        order.push('bridge');
        expect(bridgeDeps.store).toBe(store); // the bridge is built on the office store, right after the server
        return {
          launch: async (p: string, palette: number | undefined) => { launches.push([p, palette]); },
          close: async (id: number) => { closes.push(id); },
        } as unknown as RemoteBridge;
      },
      createHosts: (hostDeps) => {
        order.push('hosts');
        expect(hostDeps.nodeExe).toBe('C:\\electron\\electron.exe');
        expect(hostDeps.runAsNode).toBe(true);
        expect(hostDeps.cipher).toBe(cipher);
        expect(hostDeps.bundle).toEqual({
          tarGzPath: path.join(distDir, 'service', 'escritorio-ia-service-0.1.0+abc.tar.gz'), version: '0.1.0+abc',
        });
        return {
          autoConnect: () => {
            order.push('autoConnect');
            autoConnects++;
            return new Promise<void>(() => {}); // never settles: boot must not wait for it
          },
          shutdown: async () => { order.push('hosts.shutdown'); },
        } as unknown as HostManager;
      },
      createUi: () => { order.push('window'); },
      ...overrides,
    };
  }

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-boot-'));
    distDir = path.join(tmp, 'dist');
    fs.mkdirSync(path.join(distDir, 'service'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'service', 'escritorio-ia-service-0.1.0+abc.tar.gz'), '');
    fs.writeFileSync(path.join(distDir, 'service', 'bundle.json'),
      JSON.stringify({ file: 'escritorio-ia-service-0.1.0+abc.tar.gz', version: '0.1.0+abc' }));
    order = [];
    launcher = null;
    officeOpts = null;
    autoConnects = 0;
    launches = [];
    closes = [];
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('smoke mode skips autoConnect', async () => {
    const smoke = await boot(deps(true));
    expect(order).toEqual(['office', 'bridge', 'hosts', 'window']);
    expect(autoConnects).toBe(0);
    expect(smoke.autoConnected).toBeNull(); // nothing to wait for (and no away summary)

    order = [];
    const booted = await boot(deps(false)); // resolves although autoConnect never does
    expect(order).toEqual(['office', 'bridge', 'hosts', 'window', 'autoConnect']);
    expect(autoConnects).toBe(1);
    expect(booted.autoConnected).toBeInstanceOf(Promise); // the end of the automatic connection (away summary)
    expect(booted.paths.appData).toBe(path.join(tmp, 'roaming', 'escritorio-ia'));
  });

  it('the office launcher forwards to the bridge and lists the rooms', async () => {
    let launcherBeforeBridge: Promise<void> | null = null;
    const booted = await boot(deps(true, {
      startOffice: async (opts) => {
        launcher = opts.remote;
        officeOpts = { staticDir: opts.staticDir, distRoot: opts.distRoot };
        launcherBeforeBridge = opts.remote.launch('room://x', 1);
        launcherBeforeBridge.catch(() => {});
        return office();
      },
    }));
    expect(officeOpts).toEqual({ staticDir: path.join(distDir, 'office', 'webview'), distRoot: path.join(distDir, 'office') });
    await expect(launcherBeforeBridge).rejects.toThrow('O escritório ainda está iniciando.');

    await launcher!.launch('room://r1', 3);
    await launcher!.close(9);
    expect(launches).toEqual([['room://r1', 3]]);
    expect(closes).toEqual([9]);

    expect(launcher!.listDirectories()).toEqual([]);
    const room = booted.rooms.add({ hostAlias: 'vps-a', path: '/srv/api', name: 'API' });
    expect(launcher!.listDirectories()).toEqual([{ name: 'API', path: `room://${room.roomId}`, source: 'host' }]);
  });

  it('shutdown closes the connections before the office, once', async () => {
    const booted = await boot(deps(true));
    order = [];
    await Promise.all([booted.shutdown(), booted.shutdown()]);
    await booted.shutdown();
    expect(order).toEqual(['hosts.shutdown', 'office.close']);
  });

  it('a failed window shuts down what already started', async () => {
    await expect(boot(deps(true, { createUi: () => { throw new Error('sem janela'); } }))).rejects.toThrow('sem janela');
    expect(order).toEqual(['office', 'bridge', 'hosts', 'hosts.shutdown', 'office.close']);
  });

  it('reads the service bundle manifest next to the main bundle', () => {
    const dir = path.join(distDir, 'service');
    expect(readServiceBundle(dir)).toEqual({
      tarGzPath: path.join(dir, 'escritorio-ia-service-0.1.0+abc.tar.gz'), version: '0.1.0+abc',
    });
    fs.writeFileSync(path.join(dir, 'bundle.json'), JSON.stringify({ file: '../evil.tar.gz', version: '1' }));
    expect(() => readServiceBundle(dir)).toThrow('Manifesto do pacote do serviço inválido');
    fs.writeFileSync(path.join(dir, 'bundle.json'), JSON.stringify({ file: 'falta.tar.gz', version: '1' }));
    expect(() => readServiceBundle(dir)).toThrow('Pacote do serviço ausente');
    fs.rmSync(path.join(dir, 'bundle.json'));
    expect(() => readServiceBundle(dir)).toThrow('Pacote do serviço ausente');
  });
});
