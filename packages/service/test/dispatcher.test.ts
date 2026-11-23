import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostInfo } from '@escritorio-ia/protocol';
import { AgentManager } from '../src/agentManager.js';
import { createDispatcher } from '../src/dispatcher.js';
import { createFakeSdk } from './helpers/fakeSdk.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const HOST: HostInfo = {
  hostname: 'h', user: 'u', isRoot: false, serviceVersion: '0.0.1', protocolVersion: 1, sdkVersion: 's',
  claudeCodeVersion: null, subscriptionType: null, models: [], permissionModes: ['default'],
};

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatcher-'));
  const fake = createFakeSdk();
  const manager = new AgentManager({
    dataDir: path.join(root, 'data'), sdk: fake.sdk, idleTimeoutMs: 1_800_000, historyImportLimit: 200, isRoot: false,
  });
  cleanups.push(async () => {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const dispatch = createDispatcher({ manager, sdk: fake.sdk, hostInfo: async () => HOST });
  return { root, fake, manager, dispatch };
}

const until = async (condition: () => boolean): Promise<void> => {
  for (let i = 0; i < 500 && !condition(); i++) await new Promise<void>((r) => setImmediate(r));
  expect(condition()).toBe(true);
};

describe('dispatcher', () => {
  it('routes each request type', async () => {
    const { root, fake, manager, dispatch } = setup();
    fs.mkdirSync(path.join(root, 'sub'));
    fake.sessions.push({ sessionId: 's1', summary: 'Antiga', lastModified: 1 });
    expect(await dispatch({ type: 'host.info' })).toEqual(HOST);
    expect(await dispatch({ type: 'fs.listDirs', path: root })).toMatchObject({ path: root, dirs: [{ name: 'sub' }] });
    expect(await dispatch({ type: 'sessions.list', dir: root, offset: 0, limit: 10 }))
      .toMatchObject({ sessions: [{ sessionId: 's1', title: 'Antiga' }], hasMore: false });
    expect(await dispatch({ type: 'agent.list' })).toEqual([]);

    const created = (await dispatch({
      type: 'agent.create', name: 'A', cwd: root, model: 'haiku', permissionMode: 'default',
    })) as { agentId: string };
    const agentId = created.agentId;
    expect(manager.list()).toHaveLength(1);
    expect(await dispatch({ type: 'agent.list' })).toEqual(manager.list());

    expect(await dispatch({ type: 'agent.send', agentId, text: 'oi' })).toEqual({});
    await until(() => manager.get(agentId).summary.state === 'idle' && manager.get(agentId).summary.lastSeq > 3);
    const page = (await dispatch({ type: 'agent.history', agentId, beforeSeq: null, limit: 500 })) as { events: unknown[]; hasMore: boolean };
    expect(page.hasMore).toBe(false);
    expect(page.events.length).toBeGreaterThan(3);

    expect(await dispatch({ type: 'agent.setModel', agentId, model: 'sonnet' })).toEqual({});
    expect(fake.queries[0]!.calls.setModel).toEqual(['sonnet']);
    expect(await dispatch({ type: 'agent.setMode', agentId, mode: 'plan' })).toEqual({});
    expect(fake.queries[0]!.calls.setPermissionMode).toEqual(['plan']);
    expect(await dispatch({ type: 'agent.rename', agentId, name: 'Campanhas' })).toEqual({});
    expect(manager.get(agentId).summary.name).toBe('Campanhas');
    expect(manager.list().map((a) => a.name)).toEqual(['Campanhas']);
    expect(await dispatch({ type: 'agent.setEffort', agentId, effort: 'high' })).toEqual({});
    expect(fake.queries[0]!.calls.applyFlagSettings).toEqual([{ effortLevel: 'high' }]);
    expect(manager.get(agentId).summary.effort).toBe('high');
    expect(await dispatch({ type: 'agent.interrupt', agentId })).toEqual({});
    expect(await dispatch({ type: 'agent.close', agentId })).toEqual({});
    expect(manager.list()).toEqual([]);
  });

  it('unknown agent becomes not_found', async () => {
    const { dispatch } = setup();
    await expect(dispatch({ type: 'agent.send', agentId: 'nope', text: 'x' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(dispatch({ type: 'agent.history', agentId: 'nope', beforeSeq: null, limit: 10 })).rejects.toMatchObject({ code: 'not_found' });
    await expect(dispatch({ type: 'agent.close', agentId: 'nope' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('an invalid decision becomes bad_request', async () => {
    const { root, manager, dispatch } = setup();
    const { agentId } = await manager.create({ name: 'A', cwd: root, model: 'haiku', permissionMode: 'default' });
    await expect(dispatch({
      type: 'agent.respond', agentId, requestId: 'inexistente', decision: { kind: 'allow', scope: 'once' },
    })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
