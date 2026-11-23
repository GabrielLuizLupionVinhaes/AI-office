// escritorio-ia: arquivo novo — costura para agentes remotos (RemoteLauncher) e salas como diretórios.
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import type { Directory } from '../../core/src/messages.js';
import { AgentRuntime } from '../src/agentRuntime.js';
import { createAgentState } from '../src/agentState.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { FileStateAdapter } from '../src/fileStateAdapter.js';
import { createHttpServer } from '../src/httpServer.js';
import { claudeProvider } from '../src/providers/index.js';
import type { IPty, PtyModule, PtySpawnOptions } from '../src/terminal/ptyModule.js';
import { PtySessionManager } from '../src/terminal/ptySessionManager.js';
import type { TerminalSessions } from '../src/terminal/terminalSessions.js';
import type { RemoteLauncher } from '../src/types.js';

type Msg = Record<string, unknown>;

const ROOMS: Directory[] = [
  { name: 'Site', path: 'room://r2', source: 'host' },
  { name: 'Backend', path: 'room://r1', source: 'host' },
];

/** Records every call; `failWith` makes the next launches reject. */
class FakeRemote implements RemoteLauncher {
  launches: Array<[string, number | undefined]> = [];
  closes: number[] = [];
  failWith: string | null = null;
  closeFailWith: string | null = null;
  async launch(directoryPath: string, palette: number | undefined): Promise<void> {
    this.launches.push([directoryPath, palette]);
    if (this.failWith) throw new Error(this.failWith);
  }
  async close(officeAgentId: number): Promise<void> {
    this.closes.push(officeAgentId);
    if (this.closeFailWith) throw new Error(this.closeFailWith);
  }
  listDirectories(): Directory[] {
    return ROOMS;
  }
}

/** A connected office: every message it received, and a way to wait for one. */
class OfficeClient {
  readonly messages: Msg[] = [];
  private constructor(readonly socket: WebSocket) {
    socket.on('message', (data: Buffer) => this.messages.push(JSON.parse(data.toString()) as Msg));
  }

  static open(port: number, token: string): Promise<OfficeClient> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
      const client = new OfficeClient(socket);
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

  /** Resolves once a message of `type` has arrived after the first `skip` of them. */
  async waitFor(type: string, skip = 0, ms = 5_000): Promise<Msg> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const found = this.of(type)[skip];
      if (found) return found;
      await sleep(10);
    }
    throw new Error(`no ${type} message`);
  }

  async handshake(): Promise<void> {
    this.send({ type: 'webviewReady' });
    await this.waitFor('layoutLoaded');
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A PTY manager over a fake module: spawns nothing real, records each spawn. */
function fakeWorkingPty(): { manager: PtySessionManager; spawns: PtySpawnOptions[] } {
  const spawns: PtySpawnOptions[] = [];
  const pty: IPty = {
    pid: 4242,
    onData: () => {},
    onExit: () => {},
    write: () => {},
    resize: () => {},
    kill: () => {},
  };
  const module: PtyModule = {
    spawn: (_file, _args, options) => {
      spawns.push(options);
      return pty;
    },
  };
  return {
    manager: new PtySessionManager(() => ({ module, moduleId: 'fake-pty', reason: null })),
    spawns,
  };
}

describe('escritorio-ia: remote agents seam', () => {
  const savedOfficeHome = process.env.PIXEL_AGENTS_HOME;
  let officeHome: string;
  const cleanups: Array<() => Promise<void> | void> = [];

  beforeAll(() => {
    officeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-remote-seam-'));
    process.env.PIXEL_AGENTS_HOME = officeHome;
  });

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  afterAll(() => {
    if (savedOfficeHome === undefined) delete process.env.PIXEL_AGENTS_HOME;
    else process.env.PIXEL_AGENTS_HOME = savedOfficeHome;
    fs.rmSync(officeHome, { recursive: true, force: true });
  });

  async function boot(opts: { remote?: RemoteLauncher; ptyManager?: TerminalSessions }) {
    const store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    const runtime = new AgentRuntime(store, claudeProvider);
    const token = crypto.randomBytes(32).toString('hex');
    const { app, port } = await createHttpServer({
      embedded: false,
      host: '127.0.0.1',
      port: 0,
      token,
      store,
      runtime,
      ...opts,
    });
    cleanups.push(async () => {
      runtime.dispose();
      await app.close();
    });
    const client = await OfficeClient.open(port, token);
    cleanups.push(() => {
      client.socket.terminate();
    });
    await client.handshake();
    return { store, client };
  }

  it('launchAgent calls the remote launcher with the room path and palette', async () => {
    const remote = new FakeRemote();
    // Neither a usable terminal nor anything local: the remote launcher alone.
    const { store, client } = await boot({ remote });

    client.send({ type: 'launchAgent', directoryPath: 'room://r1', palette: 2 });
    await waitUntil(() => remote.launches.length > 0);

    expect(remote.launches).toEqual([['room://r1', 2]]);
    await sleep(100);
    expect(store.size).toBe(0); // the agent arrives from the bridge, not from here
    expect(client.of('directoryRejected')).toEqual([]);
  });

  it('a failed launch is reported as directoryRejected', async () => {
    const remote = new FakeRemote();
    remote.failWith = 'Servidor offline';
    const { client } = await boot({ remote });

    client.send({ type: 'launchAgent', directoryPath: 'room://r1' });
    const rejected = await client.waitFor('directoryRejected');

    expect(remote.launches).toEqual([['room://r1', undefined]]);
    // `launch` tells it apart from a Directory save refused by the editor (the office shows a banner).
    expect(rejected).toEqual({
      type: 'directoryRejected',
      path: 'room://r1',
      reason: 'Servidor offline',
      launch: true,
    });
  });

  it('a failed close is reported to the office that asked, and the agent stays', async () => {
    const remote = new FakeRemote();
    remote.closeFailWith = 'O servidor vps-a está offline.';
    const { store, client } = await boot({ remote });
    const id = store.nextAgentId.current++;
    store.set(
      id,
      createAgentState({
        id,
        sessionId: 'remote-1',
        projectDir: '/home/dev/backend',
        jsonlFile: '',
        isExternal: false,
        directoryName: 'Backend',
        providerId: 'remote',
        hooksOnly: true,
      }),
    );
    await client.waitFor('agentCreated');

    client.send({ type: 'closeAgent', id });
    const rejected = await client.waitFor('agentCloseRejected');

    expect(remote.closes).toEqual([id]);
    expect(rejected).toEqual({ type: 'agentCloseRejected', id, reason: 'O servidor vps-a está offline.' });
    expect(store.has(id)).toBe(true);
    expect(client.of('agentClosed')).toEqual([]);
  });

  it('closeAgent calls remote.close and keeps the agent until the bridge removes it', async () => {
    const remote = new FakeRemote();
    const { store, client } = await boot({ remote });
    const id = store.nextAgentId.current++;
    store.set(
      id,
      createAgentState({
        id,
        sessionId: 'remote-1',
        projectDir: '/home/dev/backend',
        jsonlFile: '',
        isExternal: false,
        directoryName: 'Backend',
        providerId: 'remote',
        hooksOnly: true,
      }),
    );
    await client.waitFor('agentCreated');

    client.send({ type: 'closeAgent', id });
    await waitUntil(() => remote.closes.length > 0);
    await sleep(100);

    expect(remote.closes).toEqual([id]);
    expect(store.has(id)).toBe(true);
    expect(client.of('agentClosed')).toEqual([]);

    store.delete(id); // what the RemoteBridge does when the service reports it closed
    await client.waitFor('agentClosed');
    expect(client.of('agentClosed')).toEqual([{ type: 'agentClosed', id }]);
  });

  it('handshake advertises terminals available and lists the rooms', async () => {
    const remote = new FakeRemote();
    // As the app runs it: the local terminal is disabled, the rooms are remote.
    const ptyManager = PtySessionManager.disabled('Sem terminal local no escritório');
    const { client } = await boot({ remote, ptyManager });

    expect(client.of('terminalAvailability')).toEqual([
      { type: 'terminalAvailability', available: true },
    ]);
    const expected = [
      { name: 'Backend', path: 'room://r1', source: 'host' },
      { name: 'Site', path: 'room://r2', source: 'host' },
    ];
    // Shown although showHostDirectories is off (its default).
    expect(client.of('settingsLoaded')[0]?.showHostDirectories).toBe(false);
    expect(client.of('directoriesLoaded')).toEqual([{ type: 'directoriesLoaded', directories: expected }]);

    // A Directory mutation rebroadcasts the list: the rooms stay in it.
    client.send({ type: 'removeDirectory', path: path.join(officeHome, 'nada') });
    const rebroadcast = await client.waitFor('directoriesLoaded', 1);
    expect(rebroadcast.directories).toEqual(expected);
  });

  it('without remote the original launch path is used', async () => {
    const { manager, spawns } = fakeWorkingPty();
    const { store, client } = await boot({ ptyManager: manager });
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-remote-seam-cwd-'));
    cleanups.push(() => fs.rmSync(cwd, { recursive: true, force: true }));

    client.send({ type: 'launchAgent', directoryPath: cwd });
    const opened = await client.waitFor('terminalSessionOpened');

    expect(spawns.map((s) => s.cwd)).toEqual([cwd]);
    expect(store.size).toBe(1);
    const [[id, agent]] = [...store];
    expect(opened).toEqual({ type: 'terminalSessionOpened', agentId: id });
    expect(agent.providerId).toBe(claudeProvider.id);
    manager.dispose(id);
  });
});

async function waitUntil(condition: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await sleep(10);
  }
}
