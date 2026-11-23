import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@escritorio-ia/protocol';
import { RequestBroker } from '../src/requests.js';

const suggestions = [
  { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'ls' }], behavior: 'allow', destination: 'localSettings' },
  { type: 'setMode', mode: 'acceptEdits', destination: 'localSettings' },
];

function setup() {
  const events: AgentEvent[] = [];
  const broker = new RequestBroker((e) => events.push(e));
  const ctrl = new AbortController();
  return { events, broker, ctrl };
}

describe('RequestBroker', () => {
  it('classifies requests by tool name', () => {
    const { broker, ctrl, events } = setup();
    void broker.ask('AskUserQuestion', {}, { signal: ctrl.signal, requestId: 'q' });
    void broker.ask('ExitPlanMode', {}, { signal: ctrl.signal, requestId: 'p' });
    void broker.ask('Bash', { command: 'ls' }, { signal: ctrl.signal, suggestions, toolUseID: 't1' });
    const reqs = events.flatMap((e) => (e.type === 'request' ? [e.request] : []));
    expect(reqs.map((r) => r.kind)).toEqual(['question', 'plan', 'permission']);
    expect(reqs[0]!.requestId).toBe('q');
    expect(reqs[2]!.canPersist).toBe(true);
    expect(reqs[2]!.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(reqs[2]!.toolUseId).toBe('t1');
    expect(reqs[0]!.canPersist).toBe(false);
  });

  it('allow once returns the input without updatedPermissions', async () => {
    const { broker, ctrl, events } = setup();
    const input = { command: 'ls' };
    const p = broker.ask('Bash', input, { signal: ctrl.signal, requestId: 'r', suggestions });
    expect(broker.respond('r', { kind: 'allow', scope: 'once' })).toEqual({ ok: true, followUpMode: null });
    expect(await p).toEqual({ behavior: 'allow', updatedInput: input });
    expect(events.at(-1)).toEqual({ type: 'request_resolved', requestId: 'r', outcome: 'allowed' });
  });

  it('allow session rewrites suggestion destinations', async () => {
    const { broker, ctrl } = setup();
    const p = broker.ask('Bash', {}, { signal: ctrl.signal, requestId: 'r', suggestions });
    broker.respond('r', { kind: 'allow', scope: 'session' });
    const res = await p;
    expect(res).toMatchObject({ behavior: 'allow' });
    expect((res as { updatedPermissions: unknown[] }).updatedPermissions).toEqual(
      suggestions.map((s) => ({ ...s, destination: 'session' })),
    );
    expect(suggestions[0]!.destination).toBe('localSettings');
  });

  it('allow project keeps the original suggestions', async () => {
    const { broker, ctrl } = setup();
    const p = broker.ask('Bash', {}, { signal: ctrl.signal, requestId: 'r', suggestions });
    broker.respond('r', { kind: 'allow', scope: 'project' });
    expect(await p).toMatchObject({ behavior: 'allow', updatedPermissions: suggestions });
  });

  it('deny returns the message', async () => {
    const { broker, ctrl, events } = setup();
    const p = broker.ask('Bash', {}, { signal: ctrl.signal, requestId: 'r' });
    broker.respond('r', { kind: 'deny', message: 'não' });
    expect(await p).toEqual({ behavior: 'deny', message: 'não' });
    expect(events.at(-1)).toEqual({ type: 'request_resolved', requestId: 'r', outcome: 'denied' });
  });

  it('answer merges answers for questions only', async () => {
    const { broker, ctrl, events } = setup();
    void broker.ask('Bash', {}, { signal: ctrl.signal, requestId: 'b' });
    expect(broker.respond('b', { kind: 'answer', answers: { a: 'b' } })).toEqual({ ok: false, error: 'invalid_decision' });
    expect(broker.pending()).toHaveLength(1);
    const q = broker.ask('AskUserQuestion', { questions: [1] }, { signal: ctrl.signal, requestId: 'q' });
    expect(broker.respond('q', { kind: 'answer', answers: { 'Qual?': 'X' } })).toEqual({ ok: true, followUpMode: null });
    expect(await q).toEqual({ behavior: 'allow', updatedInput: { questions: [1], answers: { 'Qual?': 'X' } } });
    expect(events.at(-1)).toEqual({ type: 'request_resolved', requestId: 'q', outcome: 'answered' });
  });

  it('approve_plan allows with the follow-up mode as a session setMode update', async () => {
    const { broker, ctrl } = setup();
    const p = broker.ask('ExitPlanMode', { plan: 'x' }, { signal: ctrl.signal, requestId: 'p' });
    expect(broker.respond('p', { kind: 'approve_plan', mode: 'acceptEdits' })).toEqual({ ok: true, followUpMode: 'acceptEdits' });
    expect(await p).toEqual({
      behavior: 'allow', updatedInput: { plan: 'x' },
      updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    });
  });

  it('reject_plan denies and plan decisions are invalid for permissions', async () => {
    const { broker, ctrl } = setup();
    const p = broker.ask('ExitPlanMode', {}, { signal: ctrl.signal, requestId: 'p' });
    void broker.ask('Bash', {}, { signal: ctrl.signal, requestId: 'b' });
    expect(broker.respond('b', { kind: 'approve_plan', mode: 'default' })).toEqual({ ok: false, error: 'invalid_decision' });
    broker.respond('p', { kind: 'reject_plan', message: 'refaça' });
    expect(await p).toEqual({ behavior: 'deny', message: 'refaça' });
  });

  it('abort cancels the request and emits cancelled', async () => {
    const { broker, ctrl, events } = setup();
    const p = broker.ask('Bash', {}, { signal: ctrl.signal, requestId: 'r' });
    ctrl.abort();
    expect(await p).toEqual({ behavior: 'deny', message: 'Cancelado' });
    expect(events.at(-1)).toEqual({ type: 'request_resolved', requestId: 'r', outcome: 'cancelled' });
    expect(broker.pending()).toEqual([]);
  });

  it('an already aborted signal cancels immediately', async () => {
    const { broker, ctrl, events } = setup();
    ctrl.abort();
    expect(await broker.ask('Bash', {}, { signal: ctrl.signal, requestId: 'r' })).toEqual({ behavior: 'deny', message: 'Cancelado' });
    expect(events.at(-1)).toEqual({ type: 'request_resolved', requestId: 'r', outcome: 'cancelled' });
  });

  it('cancelAll resolves everything as cancelled', async () => {
    const { broker, ctrl, events } = setup();
    const a = broker.ask('Bash', {}, { signal: ctrl.signal, requestId: 'a' });
    const b = broker.ask('ExitPlanMode', {}, { signal: ctrl.signal, requestId: 'b' });
    broker.cancelAll();
    expect(await a).toEqual({ behavior: 'deny', message: 'Cancelado' });
    expect(await b).toEqual({ behavior: 'deny', message: 'Cancelado' });
    expect(events.filter((e) => e.type === 'request_resolved')).toHaveLength(2);
    expect(broker.pending()).toEqual([]);
  });

  it('respond to an unknown id returns not_found', () => {
    const { broker } = setup();
    expect(broker.respond('nope', { kind: 'allow', scope: 'once' })).toEqual({ ok: false, error: 'not_found' });
  });

  it('pending lists unresolved requests only', () => {
    const { broker, ctrl } = setup();
    void broker.ask('Bash', {}, { signal: ctrl.signal, requestId: 'a' });
    void broker.ask('Bash', {}, { signal: ctrl.signal, requestId: 'b' });
    broker.respond('a', { kind: 'allow', scope: 'once' });
    expect(broker.pending().map((r) => r.requestId)).toEqual(['b']);
  });
});
