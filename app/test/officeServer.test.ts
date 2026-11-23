import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import type { Directory } from '../../vendor/pixel-agents/core/src/messages.js';
import type { RemoteLauncher } from '../../vendor/pixel-agents/server/src/types.js';
import { startOfficeServer, type OfficeServer } from '../src/main/officeServer.js';
import { resolveAppPaths, type AppPaths } from '../src/main/paths.js';

type Msg = Record<string, unknown>;

const VENDOR = fileURLToPath(new URL('../../vendor/pixel-agents/', import.meta.url));

/** Records the launches it is asked for; the office never gets an agent from it here. */
class FakeRemote implements RemoteLauncher {
  launches: Array<[string, number | undefined]> = [];
  async launch(directoryPath: string, palette: number | undefined): Promise<void> {
    this.launches.push([directoryPath, palette]);
  }
  async close(): Promise<void> {}
  listDirectories(): Directory[] {
    return [{ name: 'Backend', path: 'room://r1', source: 'host' }];
  }
}

/** A /ws client: every message it got, and a way to wait for one. */
class OfficeSocket {
  readonly messages: Msg[] = [];
  closeCode: number | null = null;
  private constructor(readonly socket: WebSocket) {
    socket.on('message', (data: Buffer) => this.messages.push(JSON.parse(data.toString()) as Msg));
    socket.on('close', (code: number) => {
      this.closeCode = code;
    });
  }

  static open(url: string, origin?: string): Promise<OfficeSocket> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, origin ? { origin } : {});
      const client = new OfficeSocket(socket);
      socket.on('open', () => resolve(client));
      socket.on('error', reject);
    });
  }

  send(msg: Msg): void {
    this.socket.send(JSON.stringify(msg));
  }

  of(type: string): Msg[] {
    return this.messages.filter((m) => m.type === type);
  }

  async waitFor(type: string, ms = 5_000): Promise<Msg> {
    await waitUntil(() => this.of(type).length > 0, ms);
    return this.of(type)[0]!;
  }

  async handshake(): Promise<void> {
    this.send({ type: 'webviewReady' });
    await this.waitFor('layoutLoaded');
  }

  close(): void {
    this.socket.terminate();
  }
}

async function waitUntil(condition: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Every file under `dir`, as paths relative to it. */
function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return (fs.readdirSync(dir, { recursive: true, withFileTypes: true }) as fs.Dirent[])
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)));
}

/** Whether a TCP connection to host:port is accepted (false on refusal or no answer). */
function accepts(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1_000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

describe('office server (embedded)', () => {
  const saved = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    PIXEL_AGENTS_HOME: process.env.PIXEL_AGENTS_HOME,
  };
  const realHome = os.homedir();
  const realOfficeDirExisted = fs.existsSync(path.join(realHome, '.pixel-agents'));
  let tmp: string;
  let fakeHome: string;
  let fixture: string;
  let paths: AppPaths;
  let remote: FakeRemote;
  let server: OfficeServer;
  const sockets: OfficeSocket[] = [];

  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-office-'));
    // The home of this test process points at an empty folder: anything the server wrote under
    // ~/.pixel-agents or ~/.claude would show up there instead of in the real profile.
    fakeHome = path.join(tmp, 'home');
    fs.mkdirSync(fakeHome);
    process.env.HOME = fakeHome;
    process.env.USERPROFILE = fakeHome;

    // Minimal office build: the page and the bundled assets, copied from the vendor.
    fixture = path.join(tmp, 'build', 'office');
    fs.mkdirSync(path.join(fixture, 'webview'), { recursive: true });
    fs.copyFileSync(path.join(VENDOR, 'webview-ui', 'index.html'), path.join(fixture, 'webview', 'index.html'));
    fs.cpSync(path.join(VENDOR, 'webview-ui', 'public', 'assets'), path.join(fixture, 'assets'), { recursive: true });

    paths = resolveAppPaths(
      { APPDATA: path.join(tmp, 'Roaming'), LOCALAPPDATA: path.join(tmp, 'Local') },
      fakeHome,
    );
    remote = new FakeRemote();
    server = await startOfficeServer({
      paths,
      staticDir: path.join(fixture, 'webview'),
      distRoot: fixture,
      remote,
    });
  });

  afterAll(async () => {
    for (const socket of sockets) socket.close();
    await server?.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  async function connect(query: string, origin?: string): Promise<OfficeSocket> {
    const socket = await OfficeSocket.open(`ws://127.0.0.1:${server.port}/ws${query}`, origin);
    sockets.push(socket);
    return socket;
  }

  it('serves index.html on 127.0.0.1 with a 64-hex token', async () => {
    expect(server.token).toMatch(/^[0-9a-f]{64}$/);
    expect(server.url).toBe(`http://127.0.0.1:${server.port}/?token=${server.token}`);

    const res = await fetch(server.url);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(fs.readFileSync(path.join(fixture, 'webview', 'index.html'), 'utf-8'));

    // Bound to the loopback only: the same port on this machine's network address refuses.
    const lan = Object.values(os.networkInterfaces())
      .flat()
      .find((i) => i && i.family === 'IPv4' && !i.internal);
    if (lan) expect(await accepts(lan.address, server.port)).toBe(false);

    // A fresh token on every run.
    const second = await startOfficeServer({
      paths,
      staticDir: path.join(fixture, 'webview'),
      distRoot: fixture,
      remote,
    });
    try {
      expect(second.token).toMatch(/^[0-9a-f]{64}$/);
      expect(second.token).not.toBe(server.token);
      expect(second.port).not.toBe(server.port);
    } finally {
      await second.close();
    }
  });

  it('accepts a websocket with the token and rejects without it', async () => {
    const office = await connect(`?token=${server.token}`);
    await office.handshake();
    expect(office.of('officeAccess')).toEqual([{ type: 'officeAccess', readOnly: false }]);
    expect(office.of('terminalAvailability')).toEqual([{ type: 'terminalAvailability', available: true }]);
    // The rooms come from the remote launcher, not from a scan.
    expect((await office.waitFor('directoriesLoaded')).directories).toEqual([
      { name: 'Backend', path: 'room://r1', source: 'host' },
    ]);
    office.send({ type: 'launchAgent', directoryPath: 'room://r1', palette: 1 });
    await waitUntil(() => remote.launches.length === 1);
    expect(remote.launches).toEqual([['room://r1', 1]]);

    // No token, or a wrong one: watch only, every command refused.
    for (const query of ['', `?token=${'0'.repeat(64)}`]) {
      const viewer = await connect(query);
      await viewer.handshake();
      expect(viewer.of('officeAccess')).toEqual([{ type: 'officeAccess', readOnly: true }]);
      viewer.send({ type: 'launchAgent', directoryPath: 'room://r1', palette: 2 });
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(remote.launches).toEqual([['room://r1', 1]]);

    // A page from another origin is turned away at the door, token or not.
    const foreign = await connect(`?token=${server.token}`, 'http://evil.example');
    await waitUntil(() => foreign.closeCode !== null);
    expect(foreign.closeCode).toBe(4003);
  });

  it('writes office data only under PIXEL_AGENTS_HOME', async () => {
    expect(process.env.PIXEL_AGENTS_HOME).toBe(paths.officeHome);

    const office = await connect(`?token=${server.token}`);
    await office.handshake();
    office.send({ type: 'setSoundEnabled', enabled: false });
    office.send({ type: 'saveLayout', layout: { version: 1, cols: 2, rows: 2, tiles: [0, 0, 0, 0] } });
    office.send({ type: 'saveAgentSeats', seats: {} });
    await waitUntil(() => ['config.json', 'layout.json', 'standalone-state.json']
      .every((name) => fs.existsSync(path.join(paths.officeHome, name))));

    // Every file the server wrote is under the office folder of the app data.
    const written = filesUnder(tmp).filter((file) => !file.startsWith(path.join('build', 'office')));
    expect(written.length).toBeGreaterThan(0);
    for (const file of written) {
      expect(path.join(tmp, file).startsWith(paths.officeHome + path.sep), file).toBe(true);
    }
    expect(filesUnder(fakeHome)).toEqual([]);
    expect(fs.readdirSync(fakeHome)).toEqual([]);
    expect(fs.existsSync(path.join(realHome, '.pixel-agents'))).toBe(realOfficeDirExisted);
  });

  it('resolveAppPaths builds every path under APPDATA, LOCALAPPDATA and the home dir', () => {
    const roaming = path.join('C:', 'Users', 'Ana', 'AppData', 'Roaming');
    const local = path.join('C:', 'Users', 'Ana', 'AppData', 'Local');
    const home = path.join('C:', 'Users', 'Ana');
    const env = { APPDATA: roaming, LOCALAPPDATA: local, HOME: 'x', USERPROFILE: 'y' };
    const appData = path.join(roaming, 'escritorio-ia');

    expect(resolveAppPaths(env, home)).toEqual({
      appData,
      officeHome: path.join(appData, 'office'),
      hostsFile: path.join(appData, 'hosts.json'),
      roomsFile: path.join(appData, 'rooms.json'),
      agentsUiFile: path.join(appData, 'agents-ui.json'),
      passwordsFile: path.join(appData, 'passwords.json'),
      knownHostsFile: path.join(appData, 'known_hosts'),
      askpassDir: path.join(local, 'escritorio-ia', 'askpass'),
      sshConfigFile: path.join(home, '.ssh', 'config'),
    });
    // Pure: the environment is read, never changed.
    expect(env).toEqual({ APPDATA: roaming, LOCALAPPDATA: local, HOME: 'x', USERPROFILE: 'y' });

    // Without the variables, the standard Windows folders under the home dir.
    const fallback = resolveAppPaths({}, home);
    expect(fallback.appData).toBe(path.join(home, 'AppData', 'Roaming', 'escritorio-ia'));
    expect(fallback.askpassDir).toBe(path.join(home, 'AppData', 'Local', 'escritorio-ia', 'askpass'));
  });
});
