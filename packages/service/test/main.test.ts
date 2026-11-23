import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { writeJsonAtomic } from '../src/files.js';
import { AlreadyRunningError, runService, sdkVersion } from '../src/main.js';
import { createFakeSdk } from './helpers/fakeSdk.js';

const tmpDirs: string[] = [];
const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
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
    await expect(runService({ home, sdk: createFakeSdk().sdk, isRoot: false })).rejects.toBeInstanceOf(AlreadyRunningError);
  });

  it('replaces a stale server.json whose pid is not alive', async () => {
    const home = tmp();
    fs.mkdirSync(path.join(home, 'service'), { recursive: true });
    fs.writeFileSync(path.join(home, 'service', 'server.json'), JSON.stringify({ pid: 2 ** 31 - 2 }));
    const service = await start(home);
    const info = JSON.parse(fs.readFileSync(path.join(home, 'service', 'server.json'), 'utf8'));
    expect(info.port).toBe(service.port);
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

describe('sdkVersion', () => {
  it('returns the installed SDK version, not the fallback', () => {
    expect(sdkVersion()).toBe('0.3.330');
  });
});
