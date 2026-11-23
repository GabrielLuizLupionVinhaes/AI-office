import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentSummary, EventEnvelope } from '@escritorio-ia/protocol';
import type { AgentRecord } from '../src/agent.js';
import { AgentManager } from '../src/agentManager.js';
import { AgentStore } from '../src/agentStore.js';
import { EventLog } from '../src/eventLog.js';
import { createFakeSdk } from './helpers/fakeSdk.js';
import { sdkResult, sdkStateChanged } from './helpers/sdkFixtures.js';

const CWD = path.resolve('/srv/projeto');
const RESTARTED = 'O serviço foi reiniciado; o trabalho em andamento foi interrompido.';
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manager-'));
  const fake = createFakeSdk();
  const make = () => new AgentManager({ dataDir, sdk: fake.sdk, idleTimeoutMs: 1_800_000, historyImportLimit: 200, isRoot: false });
  const manager = make();
  cleanups.push(async () => {
    await manager.shutdown();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { dataDir, fake, manager, make };
}

const input = { name: 'A1', cwd: CWD, model: 'haiku', permissionMode: 'default' as const };
const until = async (condition: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise<void>((r) => setImmediate(r));
  expect(condition()).toBe(true);
};
const readSaved = (dataDir: string) =>
  JSON.parse(fs.readFileSync(path.join(dataDir, 'agents.json'), 'utf8')) as AgentRecord[];

describe('AgentManager', () => {
  it('create persists the record and returns an idle summary', async () => {
    const { dataDir, manager } = setup();
    const summary = await manager.create(input);
    expect(summary).toMatchObject({ name: 'A1', cwd: CWD, model: 'haiku', state: 'idle', sessionId: null });
    const saved = readSaved(dataDir);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ agentId: summary.agentId, closed: false, resumeFrom: null });
    expect(manager.list().map((a) => a.agentId)).toEqual([summary.agentId]);
  });

  it('create keeps the chosen effort (null when not given) in the summary and the saved record', async () => {
    const { dataDir, manager } = setup();
    const plain = await manager.create(input);
    const tuned = await manager.create({ ...input, name: 'A2', effort: 'xhigh' });
    expect(plain.effort).toBeNull();
    expect(tuned.effort).toBe('xhigh');
    expect(readSaved(dataDir).map((r) => r.effort)).toEqual([null, 'xhigh']);
  });

  it('create rejects a relative cwd', async () => {
    const { manager } = setup();
    await expect(manager.create({ ...input, cwd: 'relativo' })).rejects.toMatchObject({ code: 'bad_request' });
    expect(manager.list()).toEqual([]);
  });

  it('create rejects bypassPermissions (phase 1)', async () => {
    const { manager } = setup();
    await expect(manager.create({ ...input, permissionMode: 'bypassPermissions' })).rejects.toMatchObject({ code: 'bad_request' });
    expect(manager.list()).toEqual([]);
  });

  it('create with resume imports history before the first message', async () => {
    const { dataDir, fake, manager } = setup();
    fake.history.set('old', [
      { type: 'user', uuid: 'u1', session_id: 'old', message: { role: 'user', content: 'oi antigo' }, parent_tool_use_id: null },
    ] as unknown as SessionMessage[]);
    const summary = await manager.create({ ...input, resume: { sessionId: 'old', fork: true } });
    const events = manager.since(summary.agentId, 0).map((e) => e.event);
    expect(events[0]).toMatchObject({ type: 'user_message', text: 'oi antigo', source: 'history' });
    expect(events[events.length - 1]).toMatchObject({ type: 'notice', code: 'history_imported' });
    expect(summary.lastSeq).toBe(events.length);
    expect(readSaved(dataDir)[0]!.resumeFrom).toEqual({ sessionId: 'old', fork: true });
    manager.get(summary.agentId).send('novo');
    await until(() => fake.queries.length === 1);
    expect(fake.queries[0]!.options).toMatchObject({ resume: 'old', forkSession: true });
  });

  it('restore turns working agents into sleeping with a notice', async () => {
    const { dataDir, fake, make } = setup();
    const log = new EventLog('a1', path.join(dataDir, 'agents', 'a1'));
    log.load();
    log.append({ type: 'state', state: 'working' });
    new AgentStore(path.join(dataDir, 'agents.json')).save([{
      agentId: 'a1', name: 'A1', cwd: CWD, sessionId: 'sess-1', model: 'haiku', permissionMode: 'default',
      createdAt: '2026-11-22T12:00:00.000Z', lastActivityAt: '2026-11-22T12:00:00.000Z', resumeFrom: null, closed: false,
    }]);
    const manager = make();
    cleanups.push(() => manager.shutdown());
    manager.restore();
    expect(manager.get('a1').summary.state).toBe('sleeping');
    const events = manager.since('a1', 0).map((e) => e.event);
    const notices = events.filter((e) => e.type === 'notice');
    expect(notices[notices.length - 1]).toMatchObject({
      level: 'warn', code: 'service_restarted', message: 'O serviço foi reiniciado; o trabalho em andamento foi interrompido.',
    });
    expect(events[events.length - 1]).toEqual({ type: 'state', state: 'sleeping' });
    manager.get('a1').send('segue');
    await until(() => fake.queries.length === 1);
    expect(fake.queries[0]!.options.resume).toBe('sess-1');
  });

  it('restore cancels the requests a crash left open, before the restart notice', async () => {
    const { dataDir, make } = setup();
    const log = new EventLog('a1', path.join(dataDir, 'agents', 'a1'));
    log.load();
    const request = (requestId: string) => ({
      requestId, kind: 'permission' as const, toolName: 'Bash', toolUseId: null, displayName: null, description: null,
      input: { command: 'ls' }, canPersist: false,
    });
    log.append({ type: 'state', state: 'working' });
    log.append({ type: 'request', request: request('r1') });
    log.append({ type: 'request_resolved', requestId: 'r1', outcome: 'allowed' });
    log.append({ type: 'request', request: request('r2') });
    log.append({ type: 'state', state: 'waiting' }); // o processo caiu aqui, com o r2 sem resposta
    new AgentStore(path.join(dataDir, 'agents.json')).save([{
      agentId: 'a1', name: 'A1', cwd: CWD, sessionId: 'sess-1', model: 'haiku', permissionMode: 'default',
      createdAt: '2026-11-22T12:00:00.000Z', lastActivityAt: '2026-11-22T12:00:00.000Z', resumeFrom: null, closed: false,
    }]);
    const manager = make();
    cleanups.unshift(() => manager.shutdown());
    manager.restore();

    const events = manager.since('a1', 0).map((e) => e.event);
    expect(events.filter((e) => e.type === 'request_resolved')).toEqual([
      { type: 'request_resolved', requestId: 'r1', outcome: 'allowed' },
      { type: 'request_resolved', requestId: 'r2', outcome: 'cancelled' },
    ]);
    expect(events.slice(-3)).toEqual([
      { type: 'request_resolved', requestId: 'r2', outcome: 'cancelled' },
      { type: 'notice', level: 'warn', code: 'service_restarted', message: RESTARTED },
      { type: 'state', state: 'sleeping' },
    ]);
    expect(manager.get('a1').summary).toMatchObject({ state: 'sleeping', pending: [] });
  });

  it('shutdown with work in progress leaves the restart notice and the next start resumes the session', async () => {
    const { fake, manager, make } = setup();
    fake.onTurn(async (turn) => {
      turn.emit(sdkStateChanged('running'));
      if (turn.text === 'trabalhe') await turn.waitForInterrupt(); // turno longo, ainda em andamento no encerramento
      else turn.emit(sdkResult('success', 'pronto'));
    });
    const busy = (await manager.create({ ...input, name: 'Ocupado' })).agentId;
    const idle = (await manager.create({ ...input, name: 'Parado' })).agentId;
    manager.get(busy).send('trabalhe');
    manager.get(idle).send('oi');
    await until(() => manager.get(busy).summary.sessionId !== null && manager.get(idle).summary.state === 'idle');
    const sessionId = manager.get(busy).summary.sessionId;
    expect(manager.get(busy).activeTurn).toBe(true);

    await manager.shutdown();

    const next = make();
    cleanups.unshift(() => next.shutdown()); // antes de a pasta de dados ser apagada
    next.restore();
    const events = (agentId: string) => next.since(agentId, 0).map((e) => e.event);
    expect(events(busy).slice(-2)).toEqual([
      { type: 'notice', level: 'warn', code: 'service_restarted', message: RESTARTED },
      { type: 'state', state: 'sleeping' },
    ]);
    expect(events(busy).filter((e) => e.type === 'notice')).toHaveLength(1); // o restore não repete o aviso
    expect(events(idle).some((e) => e.type === 'notice')).toBe(false); // parado: dorme sem aviso
    expect(events(idle).at(-1)).toEqual({ type: 'state', state: 'sleeping' });
    expect(next.get(busy).summary.state).toBe('sleeping');

    next.get(busy).send('segue');
    expect(fake.queries).toHaveLength(3);
    expect(fake.queries[2]!.options.resume).toBe(sessionId);
    await until(() => next.get(busy).summary.state === 'idle');
  });

  it('restore of an idle agent sleeps in memory without new events', async () => {
    const { dataDir, make } = setup();
    const log = new EventLog('a1', path.join(dataDir, 'agents', 'a1'));
    log.load();
    log.append({ type: 'state', state: 'idle' });
    new AgentStore(path.join(dataDir, 'agents.json')).save([{
      agentId: 'a1', name: 'A1', cwd: CWD, sessionId: null, model: 'haiku', permissionMode: 'default',
      createdAt: 'x', lastActivityAt: 'x', resumeFrom: null, closed: false,
    }]);
    const manager = make();
    cleanups.push(() => manager.shutdown());
    manager.restore();
    expect(manager.get('a1').summary.state).toBe('sleeping');
    expect(manager.since('a1', 0)).toHaveLength(1);
  });

  it('listeners receive envelopes and summaries until unsubscribed', async () => {
    const { manager } = setup();
    const envelopes: EventEnvelope[] = [];
    const summaries: AgentSummary[] = [];
    const unsubscribe = manager.subscribe({ onEvent: (e) => envelopes.push(e), onAgent: (s) => summaries.push(s) });
    const summary = await manager.create(input);
    expect(summaries.map((s) => s.agentId)).toContain(summary.agentId);
    manager.get(summary.agentId).send('oi');
    await until(() => envelopes.some((e) => e.event.type === 'turn_end') && manager.get(summary.agentId).summary.state === 'idle');
    expect(envelopes.some((e) => e.event.type === 'user_message')).toBe(true);
    const seqs = envelopes.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(summaries.some((s) => s.state === 'working')).toBe(true);
    unsubscribe();
    const before = { e: envelopes.length, s: summaries.length };
    await manager.close(summary.agentId);
    expect({ e: envelopes.length, s: summaries.length }).toEqual(before);
  });

  it('a throwing listener does not break the agent or other listeners', async () => {
    const { manager } = setup();
    manager.subscribe({ onEvent: () => { throw new Error('socket fechado'); }, onAgent: () => { throw new Error('socket fechado'); } });
    const envelopes: EventEnvelope[] = [];
    const summaries: AgentSummary[] = [];
    manager.subscribe({ onEvent: (e) => envelopes.push(e), onAgent: (s) => summaries.push(s) });
    const summary = await manager.create(input);
    manager.get(summary.agentId).send('oi');
    await until(() => envelopes.some((e) => e.event.type === 'turn_end') && manager.get(summary.agentId).summary.state === 'idle');
    expect(envelopes.some((e) => e.event.type === 'user_message')).toBe(true);
    expect(summaries.some((s) => s.state === 'working')).toBe(true);
    expect(manager.get(summary.agentId).summary.state).toBe('idle');
  });

  it('a renamed agent tells the listeners and keeps the name after a restart', async () => {
    const { dataDir, manager, make } = setup();
    const created = await manager.create(input);
    const seen: string[] = [];
    manager.subscribe({ onEvent: () => {}, onAgent: (s) => seen.push(s.name) });
    manager.get(created.agentId).rename('Campanhas');
    expect(seen).toEqual(['Campanhas']);
    expect(readSaved(dataDir)[0]).toMatchObject({ name: 'Campanhas' });

    const again = make();
    cleanups.push(() => again.shutdown());
    again.restore();
    expect(again.get(created.agentId).summary.name).toBe('Campanhas');
  });

  it('close hides the agent from list and persists closed', async () => {
    const { dataDir, manager } = setup();
    const summary = await manager.create(input);
    await manager.close(summary.agentId);
    expect(manager.list()).toEqual([]);
    expect(() => manager.get(summary.agentId)).toThrowError(expect.objectContaining({ code: 'not_found' }));
    expect(readSaved(dataDir)[0]!.closed).toBe(true);
  });

  it('list is oldest first', async () => {
    const { manager } = setup();
    const a = await manager.create({ ...input, name: 'A' });
    const b = await manager.create({ ...input, name: 'B' });
    expect(manager.list().map((s) => s.agentId)).toEqual([a.agentId, b.agentId]);
  });

  it('the store survives a missing file and writes through a temp file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-'));
    cleanups.push(async () => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'sub', 'agents.json');
    const store = new AgentStore(file);
    expect(store.load()).toEqual([]);
    const original = fs.renameSync;
    const calls: Array<[string, string]> = [];
    (fs as { renameSync: typeof fs.renameSync }).renameSync = ((from: string, to: string) => {
      calls.push([from, to]);
      return original(from, to);
    }) as typeof fs.renameSync;
    try {
      store.save([]);
    } finally {
      (fs as { renameSync: typeof fs.renameSync }).renameSync = original;
    }
    expect(calls).toEqual([[`${file}.tmp`, file]]);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
    expect(store.load()).toEqual([]);
  });

  it('get of an unknown agent throws not_found', () => {
    const { manager } = setup();
    expect(() => manager.get('nope')).toThrowError(expect.objectContaining({ code: 'not_found' }));
  });
});
