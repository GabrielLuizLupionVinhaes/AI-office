import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentEvent, AgentState } from '@escritorio-ia/protocol';
import { Agent, type AgentRecord } from '../src/agent.js';
import { ServiceError } from '../src/errors.js';
import { EventLog } from '../src/eventLog.js';
import { createFakeSdk } from './helpers/fakeSdk.js';
import { sdkAssistant, sdkResult, sdkStateChanged } from './helpers/sdkFixtures.js';

const IDLE_MS = 1_800_000;
const CREATED = '2026-11-22T12:00:00.000Z';
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function setup(opts: { record?: Partial<AgentRecord>; isRoot?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-'));
  const log = new EventLog('a1', dir);
  log.load();
  const fake = createFakeSdk();
  // O registro a cada onChange (o que o gerente gravaria) e até onde o log ia naquele momento.
  const saved: Array<AgentRecord & { atSeq: number }> = [];
  const agent = new Agent({
    record: {
      agentId: 'a1', name: 'Agente 1', cwd: '/srv/projeto', sessionId: null, model: 'haiku',
      permissionMode: 'default', createdAt: CREATED, lastActivityAt: CREATED, resumeFrom: null, closed: false,
      ...opts.record,
    },
    log, sdk: fake.sdk, idleTimeoutMs: IDLE_MS, isRoot: opts.isRoot ?? false,
    onChange: (a) => saved.push({ ...structuredClone(a.record), atSeq: log.lastSeq }),
  });
  cleanups.push(async () => {
    await agent.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const events = (): AgentEvent[] => log.since(0).map((e) => e.event);
  const states = (): AgentState[] => events().flatMap((e) => (e.type === 'state' ? [e.state] : []));
  return { fake, agent, log, saved, events, states };
}

/** Deixa o trabalho assíncrono andar (setImmediate não é falsificado) até a condição valer. */
async function until(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error(`não aconteceu: ${what}`);
}

/** Uma volta do laço de eventos: o que já foi emitido é processado. */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const stateIs = (agent: Agent, state: AgentState) => () => agent.summary.state === state;

describe('Agent', () => {
  it('first send starts a query with the preset, cwd, model and mode', async () => {
    vi.stubEnv('ESCRITORIO_TESTE_ENV', 'herdado');
    const { fake, agent } = setup({ record: { model: 'sonnet', permissionMode: 'acceptEdits' } });
    expect(fake.queries).toHaveLength(0);

    agent.send('oi');

    expect(fake.queries).toHaveLength(1);
    const options = fake.queries[0]!.options;
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
    expect(options.settingSources).toEqual(['user', 'project', 'local']);
    expect(options.includePartialMessages).toBe(true);
    expect(options.env?.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS).toBe('1');
    expect(options.env?.ESCRITORIO_TESTE_ENV).toBe('herdado');
    expect(options).toMatchObject({ cwd: '/srv/projeto', model: 'sonnet', permissionMode: 'acceptEdits' });
    expect(options.canUseTool).toBeTypeOf('function');
    expect(options.resume).toBeUndefined();
    await until(stateIs(agent, 'idle'), 'fim do turno');
  });

  it('a scripted turn produces user_message, working, deltas, assistant_message and idle', async () => {
    const { agent, events } = setup();

    agent.send('oi');
    expect(agent.summary.lastActivityAt).not.toBe(CREATED); // o envio já conta como atividade
    await until(stateIs(agent, 'idle'), 'fim do turno');

    expect(events().map((e) => (e.type === 'state' ? `state:${e.state}` : e.type))).toEqual([
      'user_message', 'state:working', 'session', 'assistant_delta', 'assistant_delta', 'assistant_message',
      'turn_end', 'state:idle',
    ]);
    expect(events()[0]).toEqual({ type: 'user_message', text: 'oi', source: 'app' });
    expect(agent.summary).toMatchObject({ state: 'idle', sessionId: 'fake-session-1', pending: [], lastSeq: 8 });
    expect(agent.activeTurn).toBe(false);
  });

  it('a second send reuses the running query', async () => {
    const { fake, agent, events } = setup();
    const turnEnds = () => events().filter((e) => e.type === 'turn_end').length;

    agent.send('um');
    agent.send('dois'); // chega com o primeiro turno em andamento: fica na fila
    await until(() => turnEnds() === 2, 'dois turnos');
    agent.send('três');
    await until(() => turnEnds() === 3, 'terceiro turno');

    expect(fake.queries).toHaveLength(1);
    // Só volta a idle depois do turno que estava na fila.
    expect(events().flatMap((e) => {
      if (e.type === 'state') return [`state:${e.state}`];
      return e.type === 'user_message' || e.type === 'turn_end' ? [e.type] : [];
    })).toEqual([
      'user_message', 'state:working', 'user_message', 'turn_end', 'turn_end', 'state:idle',
      'user_message', 'state:working', 'turn_end', 'state:idle',
    ]);
  });

  it('two sends answered by one merged turn end in idle when the SDK goes idle', async () => {
    const { fake, agent, events, states } = setup();
    let release!: () => void;
    fake.onTurn(async (turn) => {
      if (turn.text === 'um') {
        turn.emit(sdkStateChanged('running'));
        return; // 'dois' já está na fila: o CLI junta as duas mensagens num turno só
      }
      turn.emit(sdkAssistant('m1', 'claude-haiku-5-5', [{ type: 'text', text: 'respondi as duas' }]));
      turn.emit(sdkResult('success', 'respondi as duas'));
      await new Promise<void>((resolve) => {
        release = resolve; // o SDK ainda não avisou `idle`
      });
    });

    agent.send('um');
    agent.send('dois');
    await until(() => events().some((e) => e.type === 'turn_end'), 'resultado do turno');
    expect(agent.summary.state).toBe('working'); // um `result` sozinho não encerra a atividade
    expect(agent.activeTurn).toBe(true);

    release();
    await until(stateIs(agent, 'idle'), 'sessão parada');
    expect(agent.activeTurn).toBe(false);
    expect(events().flatMap((e) => (e.type === 'user_message' ? [e.text] : []))).toEqual(['um', 'dois']);
    expect(events().filter((e) => e.type === 'turn_end')).toHaveLength(1);
    expect(states()).toEqual(['working', 'idle']);
  });

  it('a running signal without a send moves an idle agent to working', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { fake, agent, events, states } = setup();
    agent.send('oi');
    await until(stateIs(agent, 'idle'), 'fim do turno');
    const query = fake.queries[0]!;

    query.emit(sdkStateChanged('running')); // uma tarefa em segundo plano acorda a sessão, sem envio
    query.emit(sdkStateChanged('running'));
    await until(stateIs(agent, 'working'), 'sessão acordada');
    expect(agent.activeTurn).toBe(true);
    vi.advanceTimersByTime(IDLE_MS); // trabalhando, não dorme
    expect(agent.summary.state).toBe('working');
    expect(query.calls.close).toBe(0);

    query.emit(sdkResult('success', 'tarefa concluída'));
    query.emit(sdkStateChanged('idle'));
    await until(stateIs(agent, 'idle'), 'fim da atividade');
    expect(states()).toEqual(['working', 'idle', 'working', 'idle']); // um só `working` para os dois `running`
    expect(events().filter((e) => e.type === 'user_message')).toHaveLength(1);
  });

  it('an SDK idle while a request is pending does not end the activity', async () => {
    const { fake, agent, states } = setup();
    fake.onTurn(async (turn) => {
      await turn.ask('Bash', { command: 'ls' }, { requestId: 'r1' });
      turn.emit(sdkResult('success'));
    });
    agent.send('oi');
    await until(stateIs(agent, 'waiting'), 'pedido de permissão');

    fake.queries[0]!.emit(sdkStateChanged('idle')); // fora de ordem: ainda há um pedido pendente
    await flush();
    expect(agent.activeTurn).toBe(true);
    agent.respond('r1', { kind: 'allow', scope: 'once' });
    expect(agent.summary.state).toBe('working');
    await until(stateIs(agent, 'idle'), 'fim do turno');

    expect(states()).toEqual(['working', 'waiting', 'working', 'idle']);
  });

  it('an earlier failed turn does not carry over to the next activity', async () => {
    const { fake, agent, states } = setup();
    fake.onTurn(async (turn) => {
      turn.emit(sdkResult('error_max_turns'));
    });
    agent.send('falhe');
    await until(stateIs(agent, 'error'), 'turno com erro');

    const query = fake.queries[0]!;
    query.emit(sdkStateChanged('running')); // a sessão acorda sozinha e para sem um novo `result`
    query.emit(sdkStateChanged('idle'));
    await until(stateIs(agent, 'idle'), 'atividade sem erro');

    expect(states()).toEqual(['working', 'error', 'working', 'idle']);
  });

  it('a permission request moves to waiting and back to working after respond', async () => {
    const { fake, agent, states } = setup();
    let decision: unknown;
    fake.onTurn(async (turn) => {
      turn.emit(sdkStateChanged('running'));
      decision = await turn.ask('Bash', { command: 'ls' }, { requestId: 'r1', toolUseID: 't1' });
      turn.emit(sdkResult('success', 'pronto'));
    });

    agent.send('liste os arquivos');
    await until(stateIs(agent, 'waiting'), 'pedido de permissão');
    expect(agent.summary.pending).toEqual([
      expect.objectContaining({ requestId: 'r1', kind: 'permission', toolName: 'Bash', toolUseId: 't1', input: { command: 'ls' } }),
    ]);
    expect(agent.activeTurn).toBe(true);

    expect(agent.respond('r1', { kind: 'allow', scope: 'once' })).toEqual({ ok: true });
    expect(agent.summary.state).toBe('working');
    expect(agent.summary.pending).toEqual([]);
    await until(stateIs(agent, 'idle'), 'fim do turno');

    expect(decision).toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } });
    expect(states()).toEqual(['working', 'waiting', 'working', 'idle']);
    expect(agent.respond('r1', { kind: 'allow', scope: 'once' })).toEqual({ ok: false, error: 'not_found' });
  });

  it('approving a plan sends the follow-up mode with the permission result', async () => {
    const { fake, agent, events, saved } = setup({ record: { permissionMode: 'plan' } });
    let decision: unknown;
    fake.onTurn(async (turn) => {
      decision = await turn.ask('ExitPlanMode', { plan: '1. fazer' }, { requestId: 'p1' });
      turn.emit(sdkResult('success', 'feito'));
    });

    agent.send('planeje');
    await until(stateIs(agent, 'waiting'), 'pedido de plano');
    expect(agent.respond('p1', { kind: 'approve_plan', mode: 'acceptEdits' })).toEqual({ ok: true });
    // Registro, aviso e gravação na hora; a troca no CLI vai junto da resposta ao pedido.
    expect(agent.record.permissionMode).toBe('acceptEdits');
    expect(events().at(-1)).toEqual({ type: 'settings', model: 'haiku', permissionMode: 'acceptEdits', effort: null });
    expect(saved.at(-1)).toMatchObject({ permissionMode: 'acceptEdits' });
    await until(stateIs(agent, 'idle'), 'fim do turno');

    expect(decision).toEqual({
      behavior: 'allow', updatedInput: { plan: '1. fazer' },
      updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    });
    expect(fake.queries[0]!.calls.setPermissionMode).toEqual([]); // nenhum setPermissionMode separado
    expect(events().filter((e) => e.type === 'settings')).toHaveLength(1);
  });

  it('rename changes the name in the summary and the saved record, without touching the process', async () => {
    const { fake, agent, saved, events } = setup();
    agent.send('oi');
    await until(stateIs(agent, 'idle'), 'fim do turno');
    const before = events().length;

    agent.rename('Campanhas');
    expect(agent.summary.name).toBe('Campanhas');
    expect(saved.at(-1)).toMatchObject({ name: 'Campanhas' });
    expect(events()).toHaveLength(before); // nothing in the chat history
    expect(fake.queries).toHaveLength(1); // the live session goes on
    expect(fake.queries[0]!.calls.close).toBe(0);
  });

  it('rename refuses an empty, too long or multi-line name and a closed agent', async () => {
    const { agent } = setup();
    for (const bad of ['', '   ', 'x'.repeat(61), 'duas\nlinhas']) {
      expect(() => agent.rename(bad), JSON.stringify(bad)).toThrow(ServiceError);
    }
    expect(agent.summary.name).toBe('Agente 1');
    agent.rename('  Com espaços  ');
    expect(agent.summary.name).toBe('Com espaços');
    await agent.close();
    expect(() => agent.rename('Depois')).toThrow(/fechado/);
  });

  it('setModel and setMode reach the live query and emit settings', async () => {
    const { fake, agent, events, saved } = setup();
    await agent.setModel('opus'); // sem processo: só grava e emite
    expect(fake.queries).toHaveLength(0);

    agent.send('oi');
    const query = fake.queries[0]!;
    expect(query.options.model).toBe('opus');
    await until(stateIs(agent, 'idle'), 'fim do turno');
    await agent.setMode('plan');
    await agent.setModel('sonnet');

    expect(query.calls.setPermissionMode).toEqual(['plan']);
    expect(query.calls.setModel).toEqual(['sonnet']);
    expect(events().filter((e) => e.type === 'settings')).toEqual([
      { type: 'settings', model: 'opus', permissionMode: 'default', effort: null },
      { type: 'settings', model: 'opus', permissionMode: 'plan', effort: null },
      { type: 'settings', model: 'sonnet', permissionMode: 'plan', effort: null },
    ]);
    expect(agent.summary).toMatchObject({ model: 'sonnet', permissionMode: 'plan' });
    expect(saved.at(-1)).toMatchObject({ model: 'sonnet', permissionMode: 'plan' });
  });

  it('a new agent starts without an effort option (the model default) and reports effort null', async () => {
    const { fake, agent } = setup();
    expect(agent.summary.effort).toBeNull();
    agent.send('oi');
    expect(fake.queries[0]!.options).not.toHaveProperty('effort');
  });

  it('setEffort reaches the live query as the effortLevel flag setting and emits settings', async () => {
    const { fake, agent, events, saved } = setup();
    agent.send('oi');
    await until(stateIs(agent, 'idle'), 'fim do turno');
    const query = fake.queries[0]!;

    await agent.setEffort('high');
    await agent.setEffort(null); // volta ao padrão do modelo

    expect(query.calls.applyFlagSettings).toEqual([{ effortLevel: 'high' }, { effortLevel: null }]);
    expect(events().filter((e) => e.type === 'settings')).toEqual([
      { type: 'settings', model: 'haiku', permissionMode: 'default', effort: 'high' },
      { type: 'settings', model: 'haiku', permissionMode: 'default', effort: null },
    ]);
    expect(agent.summary.effort).toBeNull();
    expect(saved.at(-1)).toMatchObject({ effort: null });
  });

  it('setEffort without a process only records it, and the next process starts with it', async () => {
    const { fake, agent, saved } = setup();
    await agent.setEffort('max');
    expect(fake.queries).toHaveLength(0);
    expect(agent.summary.effort).toBe('max');
    expect(saved.at(-1)).toMatchObject({ effort: 'max' });

    agent.send('oi');
    expect(fake.queries[0]!.options.effort).toBe('max');
    expect(fake.queries[0]!.calls.applyFlagSettings).toEqual([]);
  });

  it('setEffort records the level even when the live query rejects it', async () => {
    const { fake, agent, events } = setup();
    agent.send('oi');
    await until(stateIs(agent, 'idle'), 'fim do turno');
    const query = fake.queries[0]!;
    vi.spyOn(query, 'applyFlagSettings').mockRejectedValueOnce(new Error('recusado'));

    await expect(agent.setEffort('low')).rejects.toThrow('recusado');
    expect(agent.summary.effort).toBe('low');
    expect(events().at(-1)).toEqual({ type: 'settings', model: 'haiku', permissionMode: 'default', effort: 'low' });
  });

  it('a record saved before effort existed (no field) reads as the model default', async () => {
    const { fake, agent } = setup({ record: { effort: undefined } });
    expect(agent.summary.effort).toBeNull();
    agent.send('oi');
    expect(fake.queries[0]!.options).not.toHaveProperty('effort');
  });

  it('setMode rejects bypassPermissions on root and non-root hosts (phase 1)', async () => {
    for (const isRoot of [true, false]) {
      const { agent, fake, events } = setup({ isRoot });
      agent.send('oi');
      await until(stateIs(agent, 'idle'), 'fim do turno');

      const attempt = agent.setMode('bypassPermissions');
      await expect(attempt).rejects.toBeInstanceOf(ServiceError);
      await expect(attempt).rejects.toMatchObject({ code: 'bad_request' });
      expect(agent.record.permissionMode).toBe('default');
      expect(fake.queries[0]!.calls.setPermissionMode).toEqual([]);
      expect(events().some((e) => e.type === 'settings')).toBe(false);
    }
  });

  it('interrupt cancels a pending request', async () => {
    const { fake, agent, events } = setup();
    let decision: unknown;
    let scriptDone = false;
    fake.onTurn(async (turn) => {
      turn.emit(sdkStateChanged('running'));
      decision = await turn.ask('Bash', { command: 'rm -rf build' }, { requestId: 'r1' });
      await turn.waitForInterrupt();
      scriptDone = true;
    });

    agent.send('apague o build');
    await until(stateIs(agent, 'waiting'), 'pedido de permissão');
    await agent.interrupt();
    await until(() => scriptDone && agent.summary.state === 'idle', 'fim do turno interrompido');

    expect(fake.queries[0]!.calls.interrupt).toBe(1);
    expect(decision).toEqual({ behavior: 'deny', message: 'Cancelado' });
    expect(agent.summary.pending).toEqual([]);
    expect(agent.activeTurn).toBe(false);
    const all = events();
    expect(all).toContainEqual({ type: 'request_resolved', requestId: 'r1', outcome: 'cancelled' });
    expect(all).toContainEqual({ type: 'notice', level: 'info', code: 'interrupted', message: 'Interrompido pelo usuário.' });
    expect(all).toContainEqual(expect.objectContaining({ type: 'turn_end', subtype: 'error_during_execution' }));
    expect(all.at(-1)).toEqual({ type: 'state', state: 'idle' });
  });

  it('a turn that ends with an error result sets error and the next send clears it', async () => {
    const { fake, agent, states } = setup();
    fake.onTurn(async (turn) => {
      turn.emit(sdkResult(turn.text === 'falhe' ? 'error_max_turns' : 'success'));
    });

    agent.send('falhe');
    await until(stateIs(agent, 'error'), 'turno com erro');
    agent.send('de novo');
    await until(stateIs(agent, 'idle'), 'turno seguinte');

    expect(states()).toEqual(['working', 'error', 'working', 'idle']);
  });

  it('sleeps after the idle timeout and resumes with the saved session and mode', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { fake, agent } = setup({ record: { permissionMode: 'acceptEdits' } });
    agent.send('oi');
    await until(stateIs(agent, 'idle'), 'fim do turno');
    await agent.setMode('plan'); // o modo salvo muda durante a sessão
    vi.advanceTimersByTime(IDLE_MS / 2);
    agent.send('mais'); // atividade: a contagem recomeça
    await until(stateIs(agent, 'idle'), 'segundo turno');

    vi.advanceTimersByTime(IDLE_MS - 1);
    expect(agent.summary.state).toBe('idle');
    expect(fake.queries[0]!.calls.close).toBe(0);
    vi.advanceTimersByTime(1);
    expect(agent.summary.state).toBe('sleeping');
    expect(fake.queries[0]!.calls.close).toBe(1);

    agent.send('voltei');
    expect(fake.queries).toHaveLength(2);
    expect(fake.queries[1]!.options).toMatchObject({ resume: 'fake-session-1', permissionMode: 'plan' });
    expect(fake.queries[1]!.options.forkSession).toBeFalsy();
    await until(stateIs(agent, 'idle'), 'turno retomado');
    expect(agent.summary.sessionId).toBe('fake-session-1');
  });

  it('does not sleep while a request is pending', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const start = Date.now();
    const { fake, agent } = setup();
    fake.onTurn(async (turn) => {
      await turn.ask('Bash', { command: 'ls' }, { requestId: 'r1' });
      turn.emit(sdkResult('success'));
    });
    agent.send('oi');
    await until(stateIs(agent, 'waiting'), 'pedido de permissão');

    vi.advanceTimersByTime(IDLE_MS * 2);
    expect(agent.summary.state).toBe('waiting');
    expect(fake.queries[0]!.calls.close).toBe(0);

    agent.respond('r1', { kind: 'allow', scope: 'once' });
    await until(stateIs(agent, 'idle'), 'fim do turno');
    // A mensagem do SDK depois da resposta conta como atividade: a contagem recomeça dali.
    expect(agent.summary.lastActivityAt).toBe(new Date(start + IDLE_MS * 2).toISOString());
    vi.advanceTimersByTime(IDLE_MS - 1);
    expect(agent.summary.state).toBe('idle');
    vi.advanceTimersByTime(1);
    expect(agent.summary.state).toBe('sleeping');
  });

  it('a crashed query sets error and the next send resumes', async () => {
    const { fake, agent, events } = setup();
    fake.onTurn(async (turn) => {
      turn.emit(sdkStateChanged('running'));
      if (turn.text === 'um') {
        turn.query.crash(new Error('o processo caiu'));
        return;
      }
      turn.emit(sdkResult('success', 'de volta'));
    });

    agent.send('um');
    await until(stateIs(agent, 'error'), 'queda do processo');
    expect(events().slice(-2)).toEqual([
      { type: 'notice', level: 'error', code: 'process_error', message: 'o processo caiu' },
      { type: 'state', state: 'error' },
    ]);
    expect(agent.activeTurn).toBe(false);
    expect(fake.queries[0]!.calls.close).toBe(1);

    agent.send('dois');
    expect(fake.queries).toHaveLength(2);
    expect(fake.queries[1]!.options.resume).toBe('fake-session-1');
    await until(stateIs(agent, 'idle'), 'turno retomado');
  });

  it('a query that ends by itself without an error is treated as a crash', async () => {
    const { fake, agent, events } = setup();
    agent.send('oi');
    await until(stateIs(agent, 'idle'), 'fim do turno');

    fake.queries[0]!.close(); // o fluxo de mensagens acaba sem o agente ter pedido
    await until(stateIs(agent, 'error'), 'fim inesperado');
    expect(events().at(-2)).toMatchObject({ type: 'notice', level: 'error', code: 'process_error' });

    agent.send('de novo'); // sem isso a mensagem iria para um processo que não lê mais nada
    expect(fake.queries).toHaveLength(2);
    expect(fake.queries[1]!.options.resume).toBe('fake-session-1');
    await until(stateIs(agent, 'idle'), 'turno retomado');
  });

  it('resumeFrom with fork starts with forkSession and records the new session id', async () => {
    const { fake, agent, log, saved } = setup({ record: { resumeFrom: { sessionId: 'sessao-antiga', fork: true } } });

    agent.send('continue');
    expect(fake.queries[0]!.options).toMatchObject({ resume: 'sessao-antiga', forkSession: true });
    await until(stateIs(agent, 'idle'), 'fim do turno');

    expect(agent.record.sessionId).toBe('fake-session-1');
    expect(agent.record.resumeFrom).toBeNull();
    // Gravado já no evento `session`, sem esperar o fim do turno (uma queda no meio ainda retoma a cópia).
    const sessionSeq = log.since(0).find((e) => e.event.type === 'session')!.seq;
    expect(saved.find((r) => r.sessionId === 'fake-session-1')).toMatchObject({ resumeFrom: null, atSeq: sessionSeq });

    agent.sleep();
    agent.send('de novo'); // a cópia agora é a sessão do agente: retoma sem copiar de novo
    expect(fake.queries[1]!.options.resume).toBe('fake-session-1');
    expect(fake.queries[1]!.options.forkSession).toBeFalsy();
    await until(stateIs(agent, 'idle'), 'turno retomado');
  });

  it('stopping closes the process even when the log cannot be written', async () => {
    const { fake, agent, log } = setup();
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fake.onTurn(async (turn) => {
      await turn.ask('Bash', { command: 'ls' }, { requestId: 'r1' });
    });
    agent.send('oi');
    await until(stateIs(agent, 'waiting'), 'pedido de permissão');
    const query = fake.queries[0]!;
    vi.spyOn(log, 'append').mockImplementation(() => {
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    });

    await expect(agent.close()).rejects.toThrow('ENOSPC');

    expect(query.calls.close).toBe(1); // o CLI (root) não fica vivo e sem dono
    await until(() => query.inputEnded, 'fim da entrada');
    expect(agent.record.closed).toBe(true);
    expect(agent.summary).toMatchObject({ state: 'closed', pending: [] });
    // O cancelamento que o fechamento da query dispara não vira uncaughtException: só é relatado.
    expect(reported).toHaveBeenCalledWith(expect.stringContaining('r1'), expect.objectContaining({ code: 'ENOSPC' }));
  });

  it('close ends the query and marks the record closed', async () => {
    const { fake, agent, events, saved } = setup();
    let decision: unknown;
    fake.onTurn(async (turn) => {
      decision = await turn.ask('Bash', { command: 'ls' }, { requestId: 'r1' });
    });
    agent.send('oi');
    await until(stateIs(agent, 'waiting'), 'pedido de permissão');

    await agent.close();

    expect(fake.queries[0]!.calls.close).toBe(1);
    expect(agent.record.closed).toBe(true);
    expect(agent.summary.state).toBe('closed');
    expect(agent.summary.pending).toEqual([]);
    expect(decision).toEqual({ behavior: 'deny', message: 'Cancelado' });
    expect(events().at(-1)).toEqual({ type: 'state', state: 'closed' });
    expect(saved.at(-1)).toMatchObject({ closed: true });
    expect(() => agent.send('mais')).toThrow(ServiceError);
    expect(fake.queries).toHaveLength(1);
  });
});
