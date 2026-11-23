import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, type AgentSummary, type ClientRequest, type ServiceMessage } from '@escritorio-ia/protocol';
import { writeJsonAtomic } from '../src/files.js';
import { AlreadyRunningError, isServiceProcess, runService, sdkVersion } from '../src/main.js';
import { createFakeSdk } from './helpers/fakeSdk.js';

const tmpDirs: string[] = [];
const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const stop of stops.splice(0)) await stop();
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const tmp = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-main-'));
  tmpDirs.push(dir);
  return dir;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function start(home: string) {
  const service = await runService({ home, sdk: createFakeSdk().sdk, heartbeatMs: 50, isRoot: false });
  stops.push(service.stop);
  return service;
}

/** Como o app: hello com o token do server.json, cria um agente e manda uma mensagem. Devolve a pasta do agente. */
async function createAgentAndSend(home: string): Promise<string> {
  const { port, token } = JSON.parse(fs.readFileSync(path.join(home, 'service', 'server.json'), 'utf8')) as {
    port: number; token: string;
  };
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const messages: ServiceMessage[] = [];
  ws.on('message', (data) => messages.push(JSON.parse(String(data)) as ServiceMessage));
  const request = async (id: string, request: ClientRequest): Promise<unknown> => {
    ws.send(JSON.stringify({ type: 'request', id, request }));
    for (let i = 0; i < 600; i++) {
      const response = messages.find((m) => m.type === 'response' && m.id === id);
      if (response?.type === 'response') {
        if (!response.ok) throw new Error(response.error.message);
        return response.result;
      }
      await sleep(5);
    }
    throw new Error(`sem resposta para ${request.type}`);
  };
  try {
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    ws.send(JSON.stringify({ type: 'hello', token, protocolVersion: PROTOCOL_VERSION, cursors: {} }));
    const agent = await request('1', {
      type: 'agent.create', name: 'A1', cwd: home, model: 'haiku', permissionMode: 'default',
    }) as AgentSummary;
    await request('2', { type: 'agent.send', agentId: agent.agentId, text: 'oi' }); // grava o log do agente
    return path.join(home, 'service', 'data', 'agents', agent.agentId);
  } finally {
    ws.terminate();
  }
}

describe('writeJsonAtomic', () => {
  it.skipIf(process.platform === 'win32')('replaces an existing file with mode 0600', () => {
    const file = path.join(tmp(), 'a.json');
    fs.writeFileSync(file, '{"old":true}', { mode: 0o644 });
    writeJsonAtomic(file, { novo: 1 });
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ novo: 1 });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('replaces an existing file and leaves no temporary file behind', () => {
    const dir = tmp();
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, '{"old":true}');
    writeJsonAtomic(file, { novo: 1 });
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ novo: 1 });
    expect(fs.readdirSync(dir)).toEqual(['a.json']);
  });
});

describe('runService', () => {
  it('writes server.json with a 64-hex token and a port, and a heartbeat', async () => {
    const home = tmp();
    const service = await start(home);
    const info = JSON.parse(fs.readFileSync(path.join(home, 'service', 'server.json'), 'utf8'));
    expect(info.token).toMatch(/^[0-9a-f]{64}$/);
    expect(info.port).toBe(service.port);
    expect(info.pid).toBe(process.pid);
    expect(info.protocolVersion).toBe(1);
    expect(typeof info.serviceVersion).toBe('string');
    expect(fs.existsSync(path.join(home, 'service', 'data'))).toBe(true);
    expect(fs.existsSync(path.join(home, 'service', 'logs'))).toBe(true);

    const statePath = path.join(home, 'service', 'state.json');
    await sleep(200);
    const first = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    expect(first).toMatchObject({ pid: process.pid, activeTurns: 0, agents: 0 });
    await sleep(150);
    const second = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    expect(Date.parse(second.updatedAt)).toBeGreaterThan(Date.parse(first.updatedAt));
  });

  it('never writes the token to the log', async () => {
    const home = tmp();
    await start(home);
    const info = JSON.parse(fs.readFileSync(path.join(home, 'service', 'server.json'), 'utf8'));
    const log = fs.readFileSync(path.join(home, 'service', 'logs', 'service.log'), 'utf8');
    expect(log.length).toBeGreaterThan(0);
    expect(log).not.toContain(info.token);
  });

  it('a second runService on the same home throws AlreadyRunningError', async () => {
    const home = tmp();
    await start(home);
    // O "serviço" aqui é o processo dos testes, que não roda service.mjs: a identidade é injetada.
    const second = runService({ home, sdk: createFakeSdk().sdk, isRoot: false, isOurService: (pid) => pid === process.pid });
    await expect(second).rejects.toBeInstanceOf(AlreadyRunningError);
  });

  it('replaces a server.json whose live pid belongs to another program', async () => {
    const home = tmp();
    const file = path.join(home, 'service', 'server.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, port: 1, token: 'velho' })); // pid vivo, reaproveitado
    const checked: number[] = [];
    const service = await runService({
      home, sdk: createFakeSdk().sdk, heartbeatMs: 50, isRoot: false,
      isOurService: (pid) => {
        checked.push(pid);
        return false;
      },
    });
    stops.push(service.stop);
    expect(checked).toEqual([process.pid]);
    const info = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(info.port).toBe(service.port);
    expect(info.token).toMatch(/^[0-9a-f]{64}$/);
  });

  it('replaces a stale server.json whose pid is not alive', async () => {
    const home = tmp();
    fs.mkdirSync(path.join(home, 'service'), { recursive: true });
    fs.writeFileSync(path.join(home, 'service', 'server.json'), JSON.stringify({ pid: 2 ** 31 - 2 }));
    const service = await start(home);
    const info = JSON.parse(fs.readFileSync(path.join(home, 'service', 'server.json'), 'utf8'));
    expect(info.port).toBe(service.port);
  });

  it.skipIf(process.platform === 'win32')('keeps the service, data, logs and agent directories private (0700)', async () => {
    const home = tmp();
    fs.mkdirSync(path.join(home, 'service'), { mode: 0o755 }); // pasta aberta de uma instalação anterior
    fs.chmodSync(path.join(home, 'service'), 0o755);
    await start(home);
    const agentDir = await createAgentAndSend(home);
    const service = path.join(home, 'service');
    for (const dir of [service, path.join(service, 'data'), path.join(service, 'logs'), path.dirname(agentDir), agentDir]) {
      expect(fs.statSync(dir).mode & 0o777, dir).toBe(0o700);
    }
  });

  it('asks for owner-only (0700) service and agent directories, also over an existing install', async () => {
    const home = tmp();
    fs.mkdirSync(path.join(home, 'service')); // instalação anterior
    // O Windows ignora os modos: aqui se confere o modo pedido, em qualquer sistema (o teste acima confere o efeito).
    const mkdir = vi.spyOn(fs, 'mkdirSync');
    const chmod = vi.spyOn(fs, 'chmodSync');
    await start(home);
    const agentDir = await createAgentAndSend(home);

    const modesAsked = (dir: string) => [...new Set(mkdir.mock.calls
      .filter(([p]) => path.resolve(String(p)) === dir)
      .map(([, options]) => (typeof options === 'object' && options !== null ? options.mode : options)))];
    const service = path.join(home, 'service');
    for (const dir of [service, path.join(service, 'data'), path.join(service, 'logs'), agentDir]) {
      expect(modesAsked(dir), dir).toEqual([0o700]);
    }
    expect(chmod).toHaveBeenCalledWith(service, 0o700);
  });

  it('stop removes server.json', async () => {
    const home = tmp();
    const service = await runService({ home, sdk: createFakeSdk().sdk, heartbeatMs: 50, isRoot: false });
    const file = path.join(home, 'service', 'server.json');
    expect(fs.existsSync(file)).toBe(true);
    await service.stop();
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('isServiceProcess', () => {
  const APP = '/root/.escritorio-ia/service/app';
  const proc = (args: string[], cwd: string) => () => ({ args, cwd });

  it('on Linux, accepts only service.mjs running from the app directory', () => {
    const node = '/root/.escritorio-ia/runtime/node/bin/node';
    expect(isServiceProcess(42, APP, 'linux', proc([node, 'service.mjs'], APP))).toBe(true);
    expect(isServiceProcess(42, APP, 'linux', proc(['node', `${APP}/service.mjs`], APP))).toBe(true);
    expect(isServiceProcess(42, APP, 'linux', proc([node, 'service.mjs'], '/srv/outro'))).toBe(false);
    expect(isServiceProcess(42, APP, 'linux', proc(['python3', '-m', 'http.server'], APP))).toBe(false);
    expect(isServiceProcess(42, APP, 'linux', proc(['node', 'service.mjs.bak'], APP))).toBe(false);
    expect(isServiceProcess(42, APP, 'linux', () => null)).toBe(false); // /proc ilegível: outro usuário, ou já saiu
  });

  it('outside Linux, a live pid is enough', () => {
    expect(isServiceProcess(42, APP, 'win32', () => null)).toBe(true);
  });
});

describe('sdkVersion', () => {
  it('returns the installed SDK version, not the fallback', () => {
    expect(sdkVersion()).toBe('0.3.330');
  });
});
