import { describe, expect, it } from 'vitest';
import { parseClientMessage, type ClientRequest, type RequestResultMap } from '../src/index.js';

const req = (request: unknown) => ({ type: 'request', id: '1', request });

describe('parseClientMessage', () => {
  it('accepts a valid hello', () => {
    const r = parseClientMessage({ type: 'hello', token: 'a'.repeat(64), protocolVersion: 1, cursors: { x: 3 } });
    expect(r.ok).toBe(true);
  });

  it('rejects a hello without token', () => {
    expect(parseClientMessage({ type: 'hello', protocolVersion: 1, cursors: {} }).ok).toBe(false);
  });

  it('accepts every decision kind in agent.respond', () => {
    const decisions = [
      { kind: 'allow', scope: 'once' },
      { kind: 'allow', scope: 'session' },
      { kind: 'allow', scope: 'project' },
      { kind: 'deny', message: 'no' },
      { kind: 'answer', answers: { q: 'a' } },
      { kind: 'approve_plan', mode: 'acceptEdits' },
      { kind: 'reject_plan', message: 'redo' },
    ];
    for (const decision of decisions) {
      const r = parseClientMessage(req({ type: 'agent.respond', agentId: 'a', requestId: 'r', decision }));
      expect(r.ok, JSON.stringify(decision)).toBe(true);
    }
  });

  it('rejects an unknown request type', () => {
    expect(parseClientMessage(req({ type: 'agent.explode' })).ok).toBe(false);
  });

  it('rejects agent.send with empty text', () => {
    expect(parseClientMessage(req({ type: 'agent.send', agentId: 'a', text: '' })).ok).toBe(false);
  });

  it('bounds sessions.list limit to 1..100', () => {
    const mk = (limit: number) => req({ type: 'sessions.list', dir: '/x', offset: 0, limit });
    expect(parseClientMessage(mk(0)).ok).toBe(false);
    expect(parseClientMessage(mk(101)).ok).toBe(false);
    expect(parseClientMessage(mk(100)).ok).toBe(true);
  });

  it('accepts agent.setEffort with each level and with null (the model default)', () => {
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max', null]) {
      const r = parseClientMessage(req({ type: 'agent.setEffort', agentId: 'a', effort }));
      expect(r.ok, String(effort)).toBe(true);
    }
  });

  it('rejects agent.setEffort with an unknown level or without the field', () => {
    expect(parseClientMessage(req({ type: 'agent.setEffort', agentId: 'a', effort: 'ultra' })).ok).toBe(false);
    expect(parseClientMessage(req({ type: 'agent.setEffort', agentId: 'a' })).ok).toBe(false);
  });

  it('accepts agent.create with or without effort', () => {
    const base = { type: 'agent.create', name: 'n', cwd: '/x', model: 'default', permissionMode: 'default' };
    expect(parseClientMessage(req(base)).ok).toBe(true);
    expect(parseClientMessage(req({ ...base, effort: 'high' })).ok).toBe(true);
    expect(parseClientMessage(req({ ...base, effort: null })).ok).toBe(true);
    expect(parseClientMessage(req({ ...base, effort: 'ultra' })).ok).toBe(false);
  });

  it('agent.rename takes a 1..60 character name, trimmed, without control characters', () => {
    const mk = (name: unknown) => parseClientMessage(req({ type: 'agent.rename', agentId: 'a', name }));
    expect(mk('Campanhas').ok).toBe(true);
    expect(mk('x'.repeat(60)).ok).toBe(true);
    const trimmed = mk('  Campanhas  ');
    expect(trimmed.ok && trimmed.value.type === 'request' && trimmed.value.request).toMatchObject({ name: 'Campanhas' });
    for (const bad of ['', '   ', 'x'.repeat(61), 'linha\nquebrada', 'tab\there', 42, undefined]) {
      expect(mk(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it('rejects history limit above 500', () => {
    const r = parseClientMessage(req({ type: 'agent.history', agentId: 'a', beforeSeq: null, limit: 501 }));
    expect(r.ok).toBe(false);
  });
});

describe('RequestResultMap', () => {
  it('covers every request type exactly (fails typecheck when a key is missing or extra)', () => {
    const keys = {
      'host.info': true, 'fs.listDirs': true, 'sessions.list': true, 'agent.list': true, 'agent.create': true,
      'agent.send': true, 'agent.interrupt': true, 'agent.setModel': true, 'agent.setMode': true,
      'agent.setEffort': true, 'agent.rename': true, 'agent.respond': true, 'agent.history': true,
      'agent.close': true,
    } satisfies Record<ClientRequest['type'], true>;
    const same: Record<keyof RequestResultMap, true> = keys;
    expect(Object.keys(same)).toHaveLength(14);
  });
});
