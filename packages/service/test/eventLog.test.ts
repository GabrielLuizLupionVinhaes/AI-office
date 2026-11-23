import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventLog } from '../src/eventLog';
import type { AgentEvent } from '@escritorio-ia/protocol';

const delta = (text: string): AgentEvent => ({ type: 'assistant_delta', messageId: 'm', text });

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'evlog-'));
}

describe('EventLog', () => {
  it('assigns seq from 1 and writes one JSON line per event', () => {
    const dir = tmp();
    const log = new EventLog('a1', dir);
    log.load();
    const e1 = log.append(delta('x'), 100);
    const e2 = log.append(delta('y'), 200);
    expect([e1.seq, e2.seq]).toEqual([1, 2]);
    expect(e1).toMatchObject({ agentId: 'a1', at: 100 });
    const lines = fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]!).seq).toBe(2);
  });

  it('since returns only later events in order', () => {
    const log = new EventLog('a1', tmp());
    for (const t of ['a', 'b', 'c']) log.append(delta(t));
    expect(log.since(1).map((e) => e.seq)).toEqual([2, 3]);
    expect(log.since(3)).toEqual([]);
  });

  it('load continues numbering after a restart', () => {
    const dir = tmp();
    const a = new EventLog('a1', dir);
    a.append(delta('a'));
    const last = a.append(delta('b'));
    const b = new EventLog('a1', dir);
    b.load();
    expect(b.lastSeq).toBe(last.seq);
    expect(b.append(delta('c')).seq).toBe(last.seq + 1);
  });

  it('history skips assistant_delta and pages backwards', () => {
    const log = new EventLog('a1', tmp());
    log.append({ type: 'context', usedTokens: 1 });
    log.append(delta('1'));
    log.append({ type: 'context', usedTokens: 2 });
    log.append(delta('2'));
    log.append({ type: 'context', usedTokens: 1 });
    const page = log.history(null, 2);
    expect(page.events.map((e) => e.seq)).toEqual([3, 5]);
    expect(page.hasMore).toBe(true);
    const older = log.history(3, 2);
    expect(older.events.map((e) => e.seq)).toEqual([1]);
    expect(older.hasMore).toBe(false);
  });

  it('ignores a truncated trailing line', () => {
    const dir = tmp();
    const a = new EventLog('a1', dir);
    a.append(delta('a'));
    const last = a.append(delta('b'));
    fs.appendFileSync(path.join(dir, 'events.jsonl'), '{"agentId":');
    const b = new EventLog('a1', dir);
    b.load();
    expect(b.lastSeq).toBe(last.seq);
    expect(b.append(delta('c')).seq).toBe(last.seq + 1);
  });
});
