import { describe, expect, it, vi } from 'vitest';

import type { AgentEvent, AgentState, AgentSummary, EventEnvelope } from '@escritorio-ia/protocol';
import {
  AWAY_MAX_PAGES, AWAY_PAGE_SIZE, awayText, collectAway, eventsSince, summarizeAway, watchAway, type HistoryPage,
} from '../src/main/awaySummary.js';

function summary(agentId: string, state: AgentState = 'idle', lastSeq = 0): AgentSummary {
  return {
    agentId, name: agentId, cwd: '/srv/app', sessionId: null, model: 'default', permissionMode: 'default', state,
    pending: [], createdAt: '2026-11-23T00:00:00.000Z', lastActivityAt: '2026-11-23T00:00:00.000Z', lastSeq,
  };
}

const turnEnd = (isError = false): AgentEvent => ({
  type: 'turn_end', subtype: isError ? 'error_during_execution' : 'success', isError, durationMs: 1000, costUsd: null,
  resultText: null,
});
const user: AgentEvent = { type: 'user_message', text: 'oi', source: 'app' };
const working: AgentEvent = { type: 'state', state: 'working' };

/** The service's `agent.history` over events with seqs `1..last` (the newest page first, like EventLog.history). */
function historyOf(last: number, eventAt: (seq: number) => AgentEvent = () => user) {
  const calls: Array<[number | null, number]> = [];
  const history = async (beforeSeq: number | null, limit: number): Promise<HistoryPage> => {
    calls.push([beforeSeq, limit]);
    const end = beforeSeq === null ? last : beforeSeq - 1;
    const start = Math.max(1, end - limit + 1);
    const events: EventEnvelope[] = [];
    for (let seq = start; seq <= end; seq++) events.push({ agentId: 'a1', seq, at: seq, event: eventAt(seq) });
    return { events, hasMore: start > 1 };
  };
  return { history, calls };
}

describe('awaySummary', () => {
  it('counts finished turns since last seen', () => {
    expect(summarizeAway([
      { summary: summary('a1'), eventsSinceLastSeen: [user, working, turnEnd()] },
      // Two turns of the same agent: one agent finished.
      { summary: summary('a2'), eventsSinceLastSeen: [turnEnd(), user, turnEnd()] },
      // A turn that ended in error is not "finished".
      { summary: summary('a3', 'error'), eventsSinceLastSeen: [user, turnEnd(true)] },
      // Still going, or nothing new.
      { summary: summary('a4', 'working'), eventsSinceLastSeen: [user, working] },
      { summary: summary('a5'), eventsSinceLastSeen: [] },
    ])).toEqual({ finished: 2, waiting: 0 });
  });

  it('counts agents waiting now', () => {
    expect(summarizeAway([
      // Waiting now counts whatever happened since (it may have waited since before the app closed).
      { summary: summary('a1', 'waiting'), eventsSinceLastSeen: [] },
      { summary: summary('a2', 'waiting'), eventsSinceLastSeen: [turnEnd(), user, working] },
      { summary: summary('a3', 'working'), eventsSinceLastSeen: [] },
      { summary: summary('a4', 'sleeping'), eventsSinceLastSeen: [] },
    ])).toEqual({ finished: 1, waiting: 2 });
  });

  it('returns null when nothing happened', () => {
    expect(summarizeAway([])).toBeNull();
    expect(summarizeAway([
      { summary: summary('a1', 'idle'), eventsSinceLastSeen: [] },
      { summary: summary('a2', 'working'), eventsSinceLastSeen: [user, working] },
      { summary: summary('a3', 'error'), eventsSinceLastSeen: [turnEnd(true)] },
    ])).toBeNull();
    expect(awayText(null)).toBeNull();
  });

  it('formats only the non-zero parts', () => {
    expect(awayText({ finished: 3, waiting: 1 })).toBe('Enquanto você estava fora: 3 terminaram, 1 espera você.');
    expect(awayText({ finished: 1, waiting: 2 })).toBe('Enquanto você estava fora: 1 terminou, 2 esperam você.');
    expect(awayText({ finished: 2, waiting: 0 })).toBe('Enquanto você estava fora: 2 terminaram.');
    expect(awayText({ finished: 0, waiting: 4 })).toBe('Enquanto você estava fora: 4 esperam você.');
    expect(awayText({ finished: 0, waiting: 0 })).toBeNull();
  });

  it('reads at most two pages of history and stops at the last seen event', async () => {
    expect(AWAY_PAGE_SIZE).toBe(200);
    expect(AWAY_MAX_PAGES).toBe(2);

    // Far behind: two pages of 200 (the newest), then it stops.
    let h = historyOf(1000);
    let events = await eventsSince(h.history, 10);
    expect(h.calls).toEqual([[null, 200], [801, 200]]);
    expect(events).toHaveLength(400);

    // The first page already reaches the last seen event: only what came after it, in order.
    h = historyOf(500, (seq) => (seq === 499 ? turnEnd() : user));
    events = await eventsSince(h.history, 450);
    expect(h.calls).toEqual([[null, 200]]);
    expect(events).toHaveLength(50);
    expect(events.at(-2)).toEqual(turnEnd());

    // A short history ends with `hasMore: false`.
    h = historyOf(150);
    events = await eventsSince(h.history, 0);
    expect(h.calls).toEqual([[null, 200]]);
    expect(events).toHaveLength(150);
  });

  it('asks the history only of agents seen before that have something new', async () => {
    const finished = historyOf(9, (seq) => (seq === 8 ? turnEnd() : user));
    const untouched = historyOf(10);
    const neverSeen = historyOf(30, () => turnEnd());
    const failing = vi.fn(async (): Promise<HistoryPage> => { throw new Error('Sem conexão com o serviço.'); });
    const log = vi.fn();

    const counts = await collectAway([
      { summary: summary('a1', 'idle', 9), lastSeenSeq: 5, history: finished.history },
      { summary: summary('a2', 'idle', 10), lastSeenSeq: 10, history: untouched.history },
      // Never seen by this app (new on this PC, or created elsewhere): only "waiting" can count.
      { summary: summary('a3', 'waiting', 30), lastSeenSeq: null, history: neverSeen.history },
      // A failed read leaves that agent out of "finished"; the others still count.
      { summary: summary('a4', 'idle', 7), lastSeenSeq: 2, history: failing },
    ], log);

    expect(counts).toEqual({ finished: 1, waiting: 1 });
    expect(finished.calls).toEqual([[null, 200]]);
    expect(untouched.calls).toEqual([]);
    expect(neverSeen.calls).toEqual([]);
    expect(failing).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('shows one notice after the automatic connection', async () => {
    let connected = true;
    const changes: Array<(hosts: Array<{ status: { state: string } }>) => void> = [];
    const hosts = {
      list: () => [{ status: { state: connected ? 'connected' : 'idle' } }],
      onChange: (fn: (hosts: Array<{ status: { state: string } }>) => void) => {
        changes.push(fn);
        return () => { changes.splice(changes.indexOf(fn), 1); };
      },
    };
    let finishAuto!: () => void;
    const autoConnected = new Promise<void>((resolve) => { finishAuto = resolve; });
    const compute = vi.fn(async () => 'Enquanto você estava fora: 1 terminou.');
    const show = vi.fn();

    watchAway({ hosts, autoConnected, compute, show });
    await new Promise((r) => setTimeout(r, 0));
    expect(compute).not.toHaveBeenCalled(); // the automatic connection is still running

    finishAuto();
    await vi.waitFor(() => expect(show).toHaveBeenCalledWith('Enquanto você estava fora: 1 terminou.'));
    // Once per app start: later connections (a reconnection, another server) show nothing.
    for (const fn of [...changes]) fn([{ status: { state: 'connected' } }]);
    await new Promise((r) => setTimeout(r, 0));
    expect(compute).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledTimes(1);
    expect(changes).toHaveLength(0);

    // Nothing connected yet at the end of the automatic connection: the first server that connects decides.
    connected = false;
    const compute2 = vi.fn(async () => null);
    const show2 = vi.fn();
    watchAway({ hosts, autoConnected: Promise.resolve(), compute: compute2, show: show2 });
    await new Promise((r) => setTimeout(r, 0));
    expect(compute2).not.toHaveBeenCalled();
    for (const fn of [...changes]) fn([{ status: { state: 'connecting' } }]);
    expect(compute2).not.toHaveBeenCalled();
    for (const fn of [...changes]) fn([{ status: { state: 'connected' } }]);
    for (const fn of [...changes]) fn([{ status: { state: 'connected' } }]);
    await new Promise((r) => setTimeout(r, 0));
    expect(compute2).toHaveBeenCalledTimes(1);
    expect(show2).not.toHaveBeenCalled(); // nothing happened: no notice

    // Stopped (the app is closing) before the automatic connection ends: nothing at all.
    const compute3 = vi.fn(async () => 'x');
    const stop = watchAway({ hosts, autoConnected: Promise.resolve(), compute: compute3, show: vi.fn() });
    stop();
    await new Promise((r) => setTimeout(r, 0));
    for (const fn of [...changes]) fn([{ status: { state: 'connected' } }]);
    expect(compute3).not.toHaveBeenCalled();
  });
});
