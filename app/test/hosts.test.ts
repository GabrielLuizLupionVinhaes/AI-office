import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { HostConnection, HostStatus, ServiceBundle, ServiceClient } from '@escritorio-ia/connection';
import { resolveAppPaths, type AppPaths } from '../src/main/paths.js';
import type { RemoteBridge } from '../src/main/remoteBridge.js';
import { RoomStore } from '../src/main/rooms.js';
import { HostManager } from '../src/main/hosts.js';

const idle: HostStatus = { state: 'idle', message: null, deferredUpdate: false, serviceVersion: null };

/** Stands in for HostConnection: the test drives its status and clients; no ssh is ever spawned. */
class FakeConnection {
  status: HostStatus = { ...idle };
  client: unknown = null;
  readonly connectCalls: Array<{ value: string; remember: boolean } | undefined> = [];
  disconnectCalls = 0;
  connectImpl: () => Promise<void> = async () => {};
  disconnectImpl: () => Promise<void> = async () => {};
  private readonly statusListeners = new Set<(s: HostStatus) => void>();
  private readonly clientListeners = new Set<(c: ServiceClient) => void>();

  onStatus(fn: (s: HostStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => { this.statusListeners.delete(fn); };
  }
  onClient(fn: (c: ServiceClient) => void): () => void {
    this.clientListeners.add(fn);
    return () => { this.clientListeners.delete(fn); };
  }
  async connect(password?: { value: string; remember: boolean }): Promise<void> {
    this.connectCalls.push(password);
    await this.connectImpl();
  }
  async disconnect(): Promise<void> {
    this.disconnectCalls++;
    await this.disconnectImpl();
  }
  setState(state: HostStatus['state'], message: string | null = null): void {
    this.status = { ...this.status, state, message };
    for (const fn of [...this.statusListeners]) fn(this.status);
  }
  newClient(): ServiceClient {
    const client = { id: Math.random() } as unknown as ServiceClient;
    this.client = client;
    for (const fn of [...this.clientListeners]) fn(client);
    return client;
  }
}

describe('HostManager', () => {
  let tmp: string;
  let paths: AppPaths;
  let rooms: RoomStore;
  let attached: Array<[string, unknown]>;
  let offline: string[];
  let connections: Map<string, FakeConnection>;
  const bundle: ServiceBundle = { tarGzPath: 'x.tar.gz', version: '1.0.0' };
  const cipher = {
    isAvailable: () => true,
    encrypt: (s: string) => Buffer.from(s, 'utf-8'),
    decrypt: (b: Buffer) => b.toString('utf-8'),
  };

  function bridge(): RemoteBridge {
    return {
      attachHost: (alias: string, client: unknown) => { attached.push([alias, client]); },
      hostOffline: (alias: string) => { offline.push(alias); },
    } as unknown as RemoteBridge;
  }

  function make(overrides: {
    nodeExe?: string; connectImpl?: (host: string) => () => Promise<void>; cipher?: typeof cipher;
  } = {}): HostManager {
    return new HostManager({
      paths, bridge: bridge(), rooms, bundle, cipher: overrides.cipher ?? cipher,
      nodeExe: overrides.nodeExe ?? 'C:\\node\\node.exe', runAsNode: false,
      createConnection: (host) => {
        const fake = new FakeConnection();
        if (overrides.connectImpl) fake.connectImpl = overrides.connectImpl(host);
        connections.set(host, fake);
        return fake as unknown as HostConnection;
      },
    });
  }

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-hosts-'));
    paths = {
      ...resolveAppPaths({ APPDATA: path.join(tmp, 'roaming'), LOCALAPPDATA: path.join(tmp, 'local') }, tmp),
      sshConfigFile: path.join(tmp, 'ssh_config'),
    };
    fs.writeFileSync(paths.sshConfigFile, [
      'Host vps-a', '  HostName 10.0.0.1', '  User root', '',
      'Host vps-b', '  HostName 10.0.0.2', '',
      'Host vps-c', '  HostName 10.0.0.3', '  User dev', '',
    ].join('\n'));
    rooms = new RoomStore(paths.roomsFile);
    attached = [];
    offline = [];
    connections = new Map();
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  /** hosts.json as a previous run left it. */
  function seedMarks(marks: Record<string, Record<string, unknown>>): void {
    fs.mkdirSync(path.dirname(paths.hostsFile), { recursive: true });
    fs.writeFileSync(paths.hostsFile, JSON.stringify(marks));
  }
  const readMarksFile = () => JSON.parse(fs.readFileSync(paths.hostsFile, 'utf-8'));

  it('lists ssh config hosts and marks the ones with rooms', () => {
    rooms.add({ hostAlias: 'vps-b', path: '/srv/api', name: 'API' });
    const hosts = make().list();
    expect(hosts.map((h) => h.alias)).toEqual(['vps-a', 'vps-b', 'vps-c']);
    expect(hosts[0]).toEqual({
      alias: 'vps-a', hostName: '10.0.0.1', user: 'root', status: idle, inUse: false, rememberedPassword: false,
      keyAuth: false,
    });
    expect(hosts.map((h) => h.inUse)).toEqual([false, true, false]);
    expect(hosts[1]!.user).toBeNull();
  });

  it('connect wires the client into the bridge and goes offline on drop', async () => {
    const manager = make();
    await manager.connect('vps-a');
    const conn = connections.get('vps-a')!;
    const client = conn.newClient();
    expect(attached).toEqual([['vps-a', client]]);
    conn.setState('connected');
    expect(manager.clientFor('vps-a')).toBe(client);
    expect(manager.clientFor('vps-b')).toBeNull();

    expect(offline).toEqual([]);
    conn.setState('reconnecting');
    conn.setState('reconnecting', 'again'); // still offline: one call per transition
    conn.setState('connecting');
    expect(offline).toEqual(['vps-a']);
    conn.newClient();
    conn.setState('connected');
    conn.setState('error');
    expect(offline).toEqual(['vps-a', 'vps-a']);
  });

  it('connect forwards the password and never exposes it', async () => {
    const manager = make();
    const seen: string[] = [];
    manager.onChange((hosts) => seen.push(JSON.stringify(hosts)));
    await manager.connect('vps-a', { value: 'segredo-123', remember: false });
    expect(connections.get('vps-a')!.connectCalls).toEqual([{ value: 'segredo-123', remember: false }]);
    connections.get('vps-a')!.setState('connecting');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.join('') + JSON.stringify(manager.list())).not.toContain('segredo-123');
    const stored = fs.existsSync(paths.hostsFile) ? fs.readFileSync(paths.hostsFile, 'utf-8') : '';
    expect(stored).not.toContain('segredo-123');
  });

  it('autoConnect only connects hosts with rooms and a remembered password or a past key login', async () => {
    rooms.add({ hostAlias: 'vps-a', path: '/a', name: 'A' });
    rooms.add({ hostAlias: 'vps-b', path: '/b', name: 'B' });
    rooms.add({ hostAlias: 'vps-c', path: '/c', name: 'C' });
    seedMarks({ 'vps-a': { keyAuth: true } });
    fs.writeFileSync(paths.passwordsFile, JSON.stringify({ 'vps-b': Buffer.from('pw').toString('base64') }));
    // vps-c has a room but the app knows nothing about how it logs in: left alone, the UI asks on click.
    const manager = make();
    await manager.autoConnect();
    expect([...connections.keys()].sort()).toEqual(['vps-a', 'vps-b']);
    expect(connections.get('vps-a')!.connectCalls).toEqual([undefined]);
  });

  it.each([
    ['marked as needing a password', { 'vps-a': { needsPassword: true } }],
    // First login from the password dialog with "Lembrar": connected with a password, so no mark at all.
    ['with no mark (a password login from the dialog)', {}],
  ])('autoConnect skips a host %s when the remembered password cannot be read', async (_label, marks) => {
    // passwords.json copied from another PC (or the Windows key changed): the entry exists but does not decrypt.
    rooms.add({ hostAlias: 'vps-a', path: '/a', name: 'A' });
    seedMarks(marks);
    fs.writeFileSync(paths.passwordsFile, JSON.stringify({ 'vps-a': Buffer.from('lixo').toString('base64') }));
    const unreadable = { ...cipher, decrypt: () => { throw new Error('chave errada'); } };
    const manager = make({ cipher: unreadable });
    await manager.autoConnect();
    expect(connections.size).toBe(0); // no key-only login: the password it would have used is gone
  });

  it('autoConnect never tries a host it knows nothing about (a first key-only try on a shared server)', async () => {
    rooms.add({ hostAlias: 'vps-a', path: '/a', name: 'A' });
    const manager = make();
    await manager.autoConnect();
    expect(connections.size).toBe(0);
    expect(manager.list()[0]).toMatchObject({ status: idle, rememberedPassword: false, keyAuth: false });
  });

  it('a login with no password known marks the host as key based, and the next run connects it', async () => {
    rooms.add({ hostAlias: 'vps-a', path: '/a', name: 'A' });
    const first = make();
    await first.connect('vps-a'); // the user chose "no password" (key) in the dialog
    connections.get('vps-a')!.setState('connected');
    expect(readMarksFile()).toEqual({ 'vps-a': { keyAuth: true } });
    expect(first.list()[0]!.keyAuth).toBe(true);

    connections.clear();
    const second = make();
    await second.autoConnect();
    expect([...connections.keys()]).toEqual(['vps-a']);
  });

  it('asking for a password replaces the key mark', async () => {
    seedMarks({ 'vps-a': { keyAuth: true } });
    const manager = make();
    expect(manager.list()[0]!.keyAuth).toBe(true);
    await manager.connect('vps-a');
    connections.get('vps-a')!.setState('needs_password', 'Digite a senha do servidor.');
    expect(readMarksFile()).toEqual({ 'vps-a': { needsPassword: true } });
    expect(manager.list()[0]!.keyAuth).toBe(false);
  });

  it('a password login never marks the host as key based', async () => {
    const manager = make();
    fs.mkdirSync(path.dirname(paths.passwordsFile), { recursive: true });
    fs.writeFileSync(paths.passwordsFile, JSON.stringify({ 'vps-a': Buffer.from('pw').toString('base64') }));
    await manager.connect('vps-a');
    connections.get('vps-a')!.setState('connected');
    expect(fs.existsSync(paths.hostsFile) ? readMarksFile() : {}).toEqual({});
    expect(manager.list()[0]!.keyAuth).toBe(false);
  });

  it('auth_required is exposed so the UI can ask again', async () => {
    const manager = make();
    const changes: Array<Array<{ alias: string; state: string }>> = [];
    manager.onChange((hosts) => changes.push(hosts.map((h) => ({ alias: h.alias, state: h.status.state }))));
    await manager.connect('vps-a');
    const conn = connections.get('vps-a')!;
    conn.setState('auth_required', 'Senha recusada pelo servidor. Digite a senha novamente.');
    const view = manager.list()[0]!;
    expect(view.status.state).toBe('auth_required');
    expect(view.status.message).toMatch(/Senha recusada/);
    expect(changes.at(-1)![0]).toEqual({ alias: 'vps-a', state: 'auth_required' });
  });

  it('shutdown disconnects everything', async () => {
    const manager = make();
    await manager.connect('vps-a');
    await manager.connect('vps-b');
    let finished = 0;
    connections.get('vps-a')!.disconnectImpl = async () => { await new Promise((r) => setTimeout(r, 20)); finished++; };
    connections.get('vps-b')!.disconnectImpl = async () => { throw new Error('boom'); };
    await manager.shutdown();
    expect(finished).toBe(1); // awaited, and one failure did not skip the other
    expect(connections.get('vps-a')!.disconnectCalls).toBe(1);
    expect(connections.get('vps-b')!.disconnectCalls).toBe(1);
  });

  it('remembers that a host needs a password and skips it in autoConnect', async () => {
    rooms.add({ hostAlias: 'vps-a', path: '/a', name: 'A' });
    rooms.add({ hostAlias: 'vps-b', path: '/b', name: 'B' });
    seedMarks({ 'vps-b': { keyAuth: true } });
    const first = make();
    await first.connect('vps-a');
    connections.get('vps-a')!.setState('needs_password', 'Digite a senha do servidor.');
    expect(readMarksFile()).toEqual({ 'vps-a': { needsPassword: true }, 'vps-b': { keyAuth: true } });

    // A new app run: vps-a is skipped (the UI asks for the password on click); vps-b is key based.
    connections.clear();
    const second = make();
    await second.autoConnect();
    expect([...connections.keys()]).toEqual(['vps-b']);
    expect(second.list()[0]!.status.state).toBe('needs_password');

    // With a remembered password it is connected again.
    connections.clear();
    fs.writeFileSync(paths.passwordsFile, JSON.stringify({ 'vps-a': Buffer.from('pw').toString('base64') }));
    const third = make();
    expect(third.list()[0]!.rememberedPassword).toBe(true);
    await third.autoConnect();
    expect([...connections.keys()].sort()).toEqual(['vps-a', 'vps-b']);

    // A password login keeps the mark; a key-based login (no password known) replaces it.
    connections.get('vps-a')!.setState('connected');
    expect(readMarksFile()).toEqual({ 'vps-a': { needsPassword: true }, 'vps-b': { keyAuth: true } });
    fs.rmSync(paths.passwordsFile);
    connections.clear();
    const fourth = make();
    await fourth.connect('vps-a'); // no password known: a key-only attempt would fail, so nothing runs
    expect(connections.size).toBe(0);
    // The fake keeps no password (HostConnection would): to the manager, this login was key based.
    await fourth.connect('vps-a', { value: 'pw', remember: false });
    connections.get('vps-a')!.setState('connected');
    expect(readMarksFile()).toEqual({ 'vps-a': { keyAuth: true }, 'vps-b': { keyAuth: true } });
  });

  it('a host known to need a password asks for it instead of trying the key first', async () => {
    fs.mkdirSync(path.dirname(paths.hostsFile), { recursive: true });
    fs.writeFileSync(paths.hostsFile, JSON.stringify({ 'vps-a': { needsPassword: true } }));
    const manager = make();
    const seen: string[] = [];
    manager.onChange((hosts) => seen.push(hosts[0]!.status.state));
    expect(manager.list()[0]!.status).toEqual({
      state: 'needs_password', message: 'Digite a senha do servidor.', deferredUpdate: false, serviceVersion: null,
    });
    expect(manager.list().slice(1).map((h) => h.status.state)).toEqual(['idle', 'idle']);

    // The chip asks for the password; a connect without one starts nothing (no PasswordAuthentication=no try).
    await manager.connect('vps-a');
    expect(connections.size).toBe(0);
    expect(seen.at(-1)).toBe('needs_password');

    // With the password the login runs; after a disconnect (idle, no password known) it asks again.
    await manager.connect('vps-a', { value: 'segredo', remember: false });
    const conn = connections.get('vps-a')!;
    expect(conn.connectCalls).toEqual([{ value: 'segredo', remember: false }]);
    conn.setState('connecting');
    expect(manager.list()[0]!.status.state).toBe('connecting');
    conn.setState('idle');
    expect(manager.list()[0]!.status.state).toBe('needs_password');
    await manager.connect('vps-a');
    expect(conn.connectCalls).toHaveLength(1);

    // A remembered password is used as before: idle, and connect() without one goes through.
    fs.writeFileSync(paths.passwordsFile, JSON.stringify({ 'vps-a': Buffer.from('pw').toString('base64') }));
    expect(manager.list()[0]!.status.state).toBe('idle');
    await manager.connect('vps-a');
    expect(conn.connectCalls).toEqual([{ value: 'segredo', remember: false }, undefined]);
  });

  it('a client attached but dropped before connected still goes offline, once', async () => {
    const manager = make();
    await manager.connect('vps-a');
    const conn = connections.get('vps-a')!;
    conn.setState('connecting');
    conn.setState('tunneling');
    conn.newClient(); // the bridge may already show the welcome's agents working
    conn.setState('reconnecting', 'a conexão caiu durante o hello');
    conn.setState('connecting');
    conn.setState('reconnecting');
    expect(offline).toEqual(['vps-a']);

    // A failure before any client was attached shows nothing new to stop.
    conn.setState('connecting');
    conn.setState('error');
    expect(offline).toEqual(['vps-a']);

    // Attached, then connected, then dropped: one episode, one call.
    conn.newClient();
    conn.setState('connected');
    conn.setState('reconnecting');
    expect(offline).toEqual(['vps-a', 'vps-a']);

    // Attached and the attempt ended (cancelled by a disconnect) without reaching connected.
    conn.newClient();
    conn.setState('idle');
    expect(offline).toEqual(['vps-a', 'vps-a', 'vps-a']);
    expect(manager.clientFor('vps-b')).toBeNull();
  });

  it('a password login keeps the needs-password mark', async () => {
    fs.mkdirSync(path.dirname(paths.passwordsFile), { recursive: true });
    fs.writeFileSync(paths.passwordsFile, JSON.stringify({ 'vps-a': Buffer.from('pw1').toString('base64') }));
    const manager = make();
    await manager.connect('vps-a');
    connections.get('vps-a')!.setState('needs_password');
    connections.get('vps-a')!.setState('connected');
    expect(JSON.parse(fs.readFileSync(paths.hostsFile, 'utf-8'))).toEqual({ 'vps-a': { needsPassword: true } });
  });

  it('auth_required marks the host as needing a password', async () => {
    const manager = make();
    await manager.connect('vps-a');
    connections.get('vps-a')!.setState('auth_required');
    const file = JSON.parse(fs.readFileSync(paths.hostsFile, 'utf-8'));
    expect(file['vps-a'].needsPassword).toBe(true);
  });

  it('does not auto-connect a host that ended in error on the previous run', async () => {
    rooms.add({ hostAlias: 'vps-a', path: '/a', name: 'A' });
    rooms.add({ hostAlias: 'vps-b', path: '/b', name: 'B' });
    seedMarks({ 'vps-b': { keyAuth: true } });
    fs.writeFileSync(paths.passwordsFile, JSON.stringify({ 'vps-a': Buffer.from('pw').toString('base64') }));
    const first = make();
    await first.connect('vps-a');
    connections.get('vps-a')!.setState('error', 'tentativas de autenticação demais');
    expect(JSON.parse(fs.readFileSync(paths.hostsFile, 'utf-8'))['vps-a'].blocked).toBe('error');

    connections.clear();
    const second = make();
    await second.autoConnect(); // vps-a has a remembered password but is blocked
    expect([...connections.keys()]).toEqual(['vps-b']);
  });

  it('a user connect clears the blocked mark', async () => {
    fs.mkdirSync(path.dirname(paths.hostsFile), { recursive: true });
    fs.writeFileSync(paths.hostsFile, JSON.stringify({ 'vps-a': { blocked: 'error' } }));
    const manager = make();
    await manager.connect('vps-a');
    expect(JSON.parse(fs.readFileSync(paths.hostsFile, 'utf-8'))).toEqual({});
  });

  it('shutdown stops a running autoConnect and refuses new connects', async () => {
    rooms.add({ hostAlias: 'vps-a', path: '/a', name: 'A' });
    rooms.add({ hostAlias: 'vps-b', path: '/b', name: 'B' });
    seedMarks({ 'vps-a': { keyAuth: true }, 'vps-b': { keyAuth: true } });
    let release: () => void = () => {};
    const manager = make({
      connectImpl: (host) => host === 'vps-a' ? () => new Promise<void>((r) => { release = r; }) : async () => {},
    });
    const running = manager.autoConnect();
    await new Promise((r) => setTimeout(r, 5));
    await manager.shutdown();
    release();
    await running;
    expect([...connections.keys()]).toEqual(['vps-a']);
    await expect(manager.connect('vps-b')).rejects.toThrow(/encerr/);
    expect([...connections.keys()]).toEqual(['vps-a']);
  });

  it('overlapping autoConnect calls run one sequence', async () => {
    rooms.add({ hostAlias: 'vps-a', path: '/a', name: 'A' });
    rooms.add({ hostAlias: 'vps-b', path: '/b', name: 'B' });
    seedMarks({ 'vps-a': { keyAuth: true }, 'vps-b': { keyAuth: true } });
    const order: string[] = [];
    const manager = make({ connectImpl: (host) => async () => { order.push(host); await new Promise((r) => setTimeout(r, 10)); } });
    await Promise.all([manager.autoConnect(), manager.autoConnect()]);
    expect(order).toEqual(['vps-a', 'vps-b']);
  });

  it.each([false, true])('installs the askpass with the real wiring (runAsNode=%s)', (runAsNode) => {
    const manager = new HostManager({
      paths, bridge: bridge(), rooms, bundle, cipher, nodeExe: 'C:\node\node.exe', runAsNode,
    });
    const cmd = fs.readFileSync(path.join(paths.askpassDir, 'askpass.cmd'), 'utf-8');
    expect(cmd.includes('ELECTRON_RUN_AS_NODE')).toBe(runAsNode);
    expect(manager.list().map((h) => h.alias)).toEqual(['vps-a', 'vps-b', 'vps-c']);
  });

  it('autoConnect connects hosts one at a time', async () => {
    rooms.add({ hostAlias: 'vps-a', path: '/a', name: 'A' });
    rooms.add({ hostAlias: 'vps-b', path: '/b', name: 'B' });
    rooms.add({ hostAlias: 'vps-c', path: '/c', name: 'C' });
    seedMarks({ 'vps-a': { keyAuth: true }, 'vps-b': { keyAuth: true }, 'vps-c': { keyAuth: true } });
    let running = 0;
    let maxRunning = 0;
    const order: string[] = [];
    const manager = make({
      connectImpl: (host) => async () => {
        order.push(host);
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((r) => setTimeout(r, 10));
        running--;
      },
    });
    await manager.autoConnect();
    expect(order).toEqual(['vps-a', 'vps-b', 'vps-c']);
    expect(maxRunning).toBe(1);
  });

  it('rejects an empty nodeExe', () => {
    expect(() => make({ nodeExe: '' })).toThrow(/nodeExe/);
    expect(() => make({ nodeExe: '   ' })).toThrow(/nodeExe/);
  });

  it('connect rejects an alias that is not in the ssh config', async () => {
    const manager = make();
    await expect(manager.connect('nope')).rejects.toThrow(/nope/);
    await expect(manager.disconnect('nope')).resolves.toBeUndefined();
    expect(connections.size).toBe(0);
  });

  it('isolates throwing listeners and supports unsubscribing', async () => {
    const manager = make();
    const good: number[] = [];
    manager.onChange(() => { throw new Error('listener bug'); });
    const off = manager.onChange((hosts) => good.push(hosts.length));
    await manager.connect('vps-a');
    expect(() => connections.get('vps-a')!.setState('connecting')).not.toThrow();
    expect(good).toEqual([3]);
    off();
    connections.get('vps-a')!.setState('connected');
    expect(good).toEqual([3]);
  });

  it('onClient reports each new client after the bridge attached it', async () => {
    const manager = make();
    const seen: Array<[string, unknown, number]> = [];
    manager.onClient(() => { throw new Error('listener bug'); });
    const off = manager.onClient((alias, client) => seen.push([alias, client, attached.length]));
    await manager.connect('vps-a');
    await manager.connect('vps-b');
    const a1 = connections.get('vps-a')!.newClient();
    const b1 = connections.get('vps-b')!.newClient();
    const a2 = connections.get('vps-a')!.newClient(); // reconnection
    // Each one after the bridge (attached.length already counts it), in order, despite the throwing listener.
    expect(seen).toEqual([['vps-a', a1, 1], ['vps-b', b1, 2], ['vps-a', a2, 3]]);
    off();
    connections.get('vps-b')!.newClient();
    expect(seen).toHaveLength(3);
    expect(attached).toHaveLength(4);

    const late: string[] = [];
    manager.onClient((alias) => late.push(alias));
    await manager.shutdown();
    connections.get('vps-a')!.newClient();
    expect(late).toEqual([]); // shutdown drops the listeners
  });
});
