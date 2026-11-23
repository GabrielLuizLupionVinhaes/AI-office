// escritorio-ia: arquivo novo — o escritório não lê nem altera o ~/.claude local (Review Focus 1).
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';

/**
 * Every fs call the server code makes is checked: one naming a path under this
 * test's ~/.claude, or an empty path, is recorded. Hoisted so the fs mocks below
 * can use it before the imports run.
 */
const probe = vi.hoisted(() => ({
  claudeRoot: '',
  claudeHits: [] as string[],
  emptyPathCalls: [] as string[],
}));

/** fs functions whose second argument is a path too. */
const TWO_PATH_FUNCTIONS = new Set([
  'rename',
  'renameSync',
  'copyFile',
  'copyFileSync',
  'cp',
  'cpSync',
  'link',
  'linkSync',
  'symlink',
  'symlinkSync',
]);

function normalize(p: string): string {
  return p.replace(/\\/g, '/').toLowerCase();
}

function record(label: string, key: string, args: unknown[]): void {
  const paths = TWO_PATH_FUNCTIONS.has(key) ? args.slice(0, 2) : args.slice(0, 1);
  for (const arg of paths) {
    if (typeof arg !== 'string') continue;
    if (arg === '') probe.emptyPathCalls.push(label);
    const p = normalize(arg);
    if (probe.claudeRoot && (p === probe.claudeRoot || p.startsWith(probe.claudeRoot + '/'))) {
      probe.claudeHits.push(`${label} ${arg}`);
    }
  }
}

function probed<T extends object>(actual: T, prefix: string): T {
  const out = { ...actual } as Record<string, unknown>;
  for (const [key, value] of Object.entries(actual)) {
    if (typeof value !== 'function' || !/^[a-z]/.test(key)) continue; // classes stay as they are
    const fn = value as (...args: unknown[]) => unknown;
    out[key] = Object.assign(function (this: unknown, ...args: unknown[]) {
      record(`${prefix}.${key}`, key, args);
      return fn.apply(this, args);
    }, fn);
  }
  return out as T;
}

function probedFs(actual: typeof import('fs')): typeof import('fs') {
  const mocked = { ...probed(actual, 'fs'), promises: probed(actual.promises, 'fs.promises') };
  return { ...mocked, default: mocked } as typeof import('fs');
}

vi.mock('fs', async (importOriginal) => probedFs(await importOriginal<typeof import('fs')>()));
vi.mock('node:fs', async (importOriginal) => probedFs(await importOriginal<typeof import('fs')>()));

// HOME/USERPROFILE point at a temp home ONLY inside this test process, with a
// known ~/.claude/settings.json; restored in afterAll.
const savedEnv = {
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  PIXEL_AGENTS_HOME: process.env.PIXEL_AGENTS_HOME,
};
const testHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-no-claude-'));
const settingsFile = path.join(testHome, '.claude', 'settings.json');
const SETTINGS = `${JSON.stringify({ model: 'opus', permissions: { allow: ['Bash(ls)'] } }, null, 2)}\n`;
fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
fs.writeFileSync(settingsFile, SETTINGS);
const settingsMtime = fs.statSync(settingsFile).mtimeMs;
process.env.HOME = testHome;
process.env.USERPROFILE = testHome;
process.env.PIXEL_AGENTS_HOME = path.join(testHome, 'office');
probe.claudeRoot = normalize(path.join(testHome, '.claude'));

// Imported after the home is set, so module load is covered too.
const { createHttpServer } = await import('../src/httpServer.js');
const { AgentStateStore } = await import('../src/agentStateStore.js');
const { AgentRuntime } = await import('../src/agentRuntime.js');
const { FileStateAdapter } = await import('../src/fileStateAdapter.js');
const { createAgentState } = await import('../src/agentState.js');
const { claudeProvider } = await import('../src/providers/index.js');

type Msg = Record<string, unknown>;

async function bootOffice() {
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
  });
  return { app, port, token, store, runtime };
}

/** Connect with the token, send webviewReady, and collect everything until a
 *  settle window after layoutLoaded (the hooks follow-ups are async). */
function handshake(port: number, token: string): Promise<{ socket: WebSocket; messages: Msg[] }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    const messages: Msg[] = [];
    const fail = setTimeout(() => reject(new Error('handshake timed out')), 8_000);
    socket.on('open', () => socket.send(JSON.stringify({ type: 'webviewReady' })));
    socket.on('message', (data: Buffer) => {
      const msg = JSON.parse(data.toString()) as Msg;
      messages.push(msg);
      if (msg.type === 'layoutLoaded') {
        setTimeout(() => {
          clearTimeout(fail);
          resolve({ socket, messages });
        }, 500);
      }
    });
    socket.on('error', reject);
  });
}

function nextMessage(socket: WebSocket, type: string): Promise<Msg> {
  return new Promise((resolve, reject) => {
    const fail = setTimeout(() => reject(new Error(`no ${type} message`)), 5_000);
    const onMessage = (data: Buffer) => {
      const msg = JSON.parse(data.toString()) as Msg;
      if (msg.type !== type) return;
      clearTimeout(fail);
      socket.off('message', onMessage);
      resolve(msg);
    };
    socket.on('message', onMessage);
  });
}

describe('escritorio-ia: no effects on the local ~/.claude', () => {
  afterAll(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(testHome, { recursive: true, force: true });
  });

  it('does not touch ~/.claude on boot and handshake', async () => {
    const office = await bootOffice();
    const { socket, messages } = await handshake(office.port, office.token);
    const hits = [...probe.claudeHits];
    socket.terminate();
    office.runtime.dispose();
    await office.app.close();

    expect(messages.some((m) => m.type === 'officeAccess' && m.readOnly === false)).toBe(true);
    expect(hits).toEqual([]);
    expect(messages.filter((m) => m.type === 'hooksConsentRequest')).toEqual([]);
    const statuses = messages.filter((m) => m.type === 'hooksStatus');
    expect(statuses).toEqual([{ type: 'hooksStatus', providerId: 'claude', installed: false }]);
    expect(messages.find((m) => m.type === 'settingsLoaded')?.hooksEnabled).toBe(false);
    expect(fs.readFileSync(settingsFile, 'utf-8')).toBe(SETTINGS);
    expect(fs.statSync(settingsFile).mtimeMs).toBe(settingsMtime);
    expect(fs.readdirSync(path.dirname(settingsFile))).toEqual(['settings.json']);
  });

  it('diagnostics of a headless agent without transcript does not throw', async () => {
    const office = await bootOffice();
    const id = office.store.nextAgentId.current++;
    office.store.set(
      id,
      createAgentState({
        id,
        sessionId: 'remote-session-1',
        projectDir: '/home/dev/projeto',
        jsonlFile: '',
        isExternal: false,
        directoryName: 'Projeto',
        providerId: 'remote',
        hooksOnly: true,
      }),
    );
    const { socket } = await handshake(office.port, office.token);
    probe.emptyPathCalls.length = 0;
    const reply = nextMessage(socket, 'agentDiagnostics');
    socket.send(JSON.stringify({ type: 'requestDiagnostics' }));
    const diagnostics = await reply;
    const emptyPathCalls = [...probe.emptyPathCalls];
    socket.terminate();
    office.runtime.dispose();
    await office.app.close();

    expect(diagnostics.agents).toEqual([
      expect.objectContaining({ id, jsonlFile: '', jsonlExists: false, fileSize: 0 }),
    ]);
    // No filesystem probe for a transcript that does not exist locally.
    expect(emptyPathCalls).toEqual([]);
  });

  it('directory suggestions do not scan ~/.claude/projects', async () => {
    // A local Claude session the vendor's suggestion scan would offer.
    const sessionDir = path.join(testHome, '.claude', 'projects', 'local-session');
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionDir, 's1.jsonl'),
      `${JSON.stringify({ type: 'user', cwd: testHome, sessionId: 's1' })}\n`,
    );
    probe.claudeHits.length = 0;

    const office = await bootOffice();
    const { socket } = await handshake(office.port, office.token);
    const reply = nextMessage(socket, 'directorySuggestions');
    socket.send(JSON.stringify({ type: 'requestDirectorySuggestions' }));
    const suggestions = await reply;
    const hits = [...probe.claudeHits];
    socket.terminate();
    office.runtime.dispose();
    await office.app.close();

    expect(hits).toEqual([]);
    expect(suggestions.paths).toEqual([]);
  });
});
