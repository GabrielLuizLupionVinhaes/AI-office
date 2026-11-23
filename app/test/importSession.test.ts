import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ServiceClient } from '@escritorio-ia/connection';
import type { AgentSummary, ClientRequest } from '@escritorio-ia/protocol';
import { AgentStateStore } from '../../vendor/pixel-agents/server/src/agentStateStore.js';
import { FileStateAdapter } from '../../vendor/pixel-agents/server/src/fileStateAdapter.js';
import { RemoteBridge, type AgentKey } from '../src/main/remoteBridge.js';
import { RoomStore } from '../src/main/rooms.js';

class FakeClient {
  readonly requests: ClientRequest[] = [];
  respond: (request: ClientRequest) => unknown = () => ({});
  on(): () => void {
    return () => {};
  }
  async request<T>(request: ClientRequest): Promise<T> {
    this.requests.push(request);
    return (await this.respond(request)) as T;
  }
  asClient(): ServiceClient {
    return this as unknown as ServiceClient;
  }
}

function summary(agentId: string, over: Partial<AgentSummary> = {}): AgentSummary {
  return {
    agentId, name: 'x', cwd: '/home/app-x', sessionId: null, model: 'default', permissionMode: 'default',
    state: 'idle', pending: [], createdAt: '2026-11-23T10:00:00.000Z', lastActivityAt: '2026-11-23T10:00:00.000Z',
    lastSeq: 0, ...over,
  };
}

describe('RemoteBridge.importSession', () => {
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, PIXEL_AGENTS_HOME: process.env.PIXEL_AGENTS_HOME };
  let tmp: string;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-import-'));
    fs.mkdirSync(path.join(tmp, 'home'));
    process.env.HOME = path.join(tmp, 'home');
    process.env.USERPROFILE = path.join(tmp, 'home');
  });
  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  function setup() {
    const dir = fs.mkdtempSync(path.join(tmp, 'case-'));
    process.env.PIXEL_AGENTS_HOME = path.join(dir, 'office');
    const store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    const rooms = new RoomStore(path.join(dir, 'rooms.json'));
    const room = rooms.add({ hostAlias: 'vps-a', path: '/home/app-x', name: 'App X' });
    const client = new FakeClient();
    let online = true;
    const launched: Array<[AgentKey, number]> = [];
    const bridge = new RemoteBridge({
      store, rooms, uiStateFile: path.join(dir, 'agents-ui.json'),
      clientFor: () => (online ? client.asClient() : null),
      onAgentLaunched: (key, officeId) => launched.push([key, officeId]),
    });
    return { bridge, client, room, launched, offline: () => { online = false; } };
  }

  it('importSession creates the agent with resume and opens its chat', async () => {
    const t = setup();
    t.client.respond = (req) => (req.type === 'agent.create' ? summary('a7', { name: req.name }) : {});

    await t.bridge.importSession(t.room.roomId, { sessionId: 's-1', fork: true, title: 'Corrigir o login' });
    expect(t.client.requests).toEqual([{
      type: 'agent.create', name: 'Corrigir o login', cwd: '/home/app-x', model: 'default', permissionMode: 'default',
      resume: { sessionId: 's-1', fork: true },
    }]);
    const id = t.bridge.officeIdOf({ hostAlias: 'vps-a', agentId: 'a7' });
    expect(id).not.toBeNull();
    expect(t.launched).toEqual([[{ hostAlias: 'vps-a', agentId: 'a7' }, id]]);

    // Continue (no fork); a long title is cut to 40 characters, an empty one gets the fallback name.
    await t.bridge.importSession(t.room.roomId, { sessionId: 's-2', fork: false, title: 'x'.repeat(60) });
    expect(t.client.requests[1]).toMatchObject({ name: 'x'.repeat(40), resume: { sessionId: 's-2', fork: false } });
    await t.bridge.importSession(t.room.roomId, { sessionId: 's-3', fork: false, title: '   ' });
    expect(t.client.requests[2]).toMatchObject({ name: 'Conversa importada' });
  });

  it('importSession is refused for an unknown room or an offline server', async () => {
    const t = setup();
    await expect(t.bridge.importSession('nope', { sessionId: 's', fork: false, title: 't' })).rejects.toThrow(/Sala não encontrada/);
    t.offline();
    await expect(t.bridge.importSession(t.room.roomId, { sessionId: 's', fork: false, title: 't' })).rejects.toThrow(/offline/);
    expect(t.client.requests).toEqual([]);
  });
});
