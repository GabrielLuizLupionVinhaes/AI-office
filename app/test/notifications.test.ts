import { describe, expect, it } from 'vitest';

import type { EventEnvelope, PendingRequest } from '@escritorio-ia/protocol';
import {
  createNotifier, decideNotification, deliverNotification, NOTIFICATION_TITLE, type NotificationText,
} from '../src/main/notifications.js';
import type { AgentKey } from '../src/main/remoteBridge.js';

const key: AgentKey = { hostAlias: 'vps-a', agentId: 'ag-1' };

function request(kind: PendingRequest['kind'], toolName: string): EventEnvelope['event'] {
  return {
    type: 'request',
    request: {
      requestId: `r-${kind}`, kind, toolName, toolUseId: null, displayName: null, description: null, input: {},
      canPersist: false,
    },
  };
}

function turnEnd(isError: boolean): EventEnvelope['event'] {
  return { type: 'turn_end', subtype: isError ? 'error_during_execution' : 'success', isError, durationMs: 10, costUsd: null, resultText: null };
}

const env = (event: EventEnvelope['event']): EventEnvelope => ({ agentId: key.agentId, seq: 1, at: 1, event });

describe('notifications', () => {
  it('notifies requests and turn ends only when the chat is not focused', () => {
    const cases: Array<[EventEnvelope['event'], string]> = [
      [request('permission', 'Bash'), 'API #1: pede permissão para Bash'],
      [request('question', 'AskUserQuestion'), 'API #1: fez uma pergunta'],
      [request('plan', 'ExitPlanMode'), 'API #1: quer aprovar um plano'],
      [turnEnd(false), 'API #1: terminou'],
      [turnEnd(true), 'API #1: parou com erro'],
    ];
    const decide = (event: EventEnvelope['event'], focusedKey: AgentKey | null, windowFocused: boolean) =>
      decideNotification({ key, envelope: env(event), agentName: 'API #1', focusedKey, windowFocused });

    for (const [event, body] of cases) {
      // Its chat is open and the window has focus: the user is already looking.
      expect(decide(event, { ...key }, true)).toBeNull();
      // Window without focus, even with its chat open.
      expect(decide(event, { ...key }, false)).toEqual({ title: NOTIFICATION_TITLE, body });
      // Another chat open (or none), window focused.
      expect(decide(event, { hostAlias: 'vps-a', agentId: 'ag-2' }, true)).toEqual({ title: NOTIFICATION_TITLE, body });
      expect(decide(event, { hostAlias: 'vps-b', agentId: 'ag-1' }, true)).toEqual({ title: NOTIFICATION_TITLE, body });
      expect(decide(event, null, true)).toEqual({ title: NOTIFICATION_TITLE, body });
    }
    expect(NOTIFICATION_TITLE).toBe('Escritório de IAs');

    // Nothing else becomes a notification.
    for (const event of [
      { type: 'state', state: 'working' },
      { type: 'assistant_delta', messageId: 'm', text: 'oi' },
      { type: 'request_resolved', requestId: 'r', outcome: 'allowed' },
      { type: 'context', usedTokens: 10 },
    ] as Array<EventEnvelope['event']>) {
      expect(decide(event, null, false)).toBeNull();
    }
  });

  it('clicking a notification focuses the window and opens that chat', () => {
    const shown: Array<{ note: NotificationText; click: () => void }> = [];
    const calls: string[] = [];
    let focusedKey: AgentKey | null = null;
    let windowFocused = true;
    const notify = createNotifier({
      show: (note, click) => { shown.push({ note, click }); },
      focusWindow: () => { calls.push('focus'); },
      openChat: (officeId) => { calls.push(`open ${officeId}`); },
      officeIdOf: (k) => (k.hostAlias === 'vps-a' && k.agentId === 'ag-1' ? 12 : null),
      focusedKey: () => focusedKey,
      windowFocused: () => windowFocused,
    });

    notify(key, env(turnEnd(false)), 'API #1');
    expect(shown.map((s) => s.note)).toEqual([{ title: NOTIFICATION_TITLE, body: 'API #1: terminou' }]);
    shown[0]!.click();
    expect(calls).toEqual(['focus', 'open 12']);

    // Focus is read at the moment of each event.
    focusedKey = { ...key };
    notify(key, env(turnEnd(false)), 'API #1');
    expect(shown).toHaveLength(1);
    windowFocused = false;
    notify(key, env(request('question', 'AskUserQuestion')), 'API #1');
    expect(shown).toHaveLength(2);

    // An agent that already left the office: the click only focuses the window.
    notify({ hostAlias: 'vps-a', agentId: 'gone' }, env(turnEnd(true)), 'Velho');
    shown[2]!.click();
    expect(calls).toEqual(['focus', 'open 12', 'focus']);
  });
});

describe('deliverNotification (taskbar flash fallback)', () => {
  it('tries the toast and does not flash when it works', () => {
    const calls: string[] = [];
    deliverNotification({ supported: true, kind: 'permission', toast: () => calls.push('toast'), flash: (k) => calls.push(`flash ${k}`) });
    expect(calls).toEqual(['toast']);
  });

  it('flashes when the toast reports failure', () => {
    const calls: string[] = [];
    deliverNotification({
      supported: true, kind: 'turn_end',
      toast: (onFailed) => { calls.push('toast'); onFailed(); },
      flash: (k) => calls.push(`flash ${k}`),
    });
    expect(calls).toEqual(['toast', 'flash turn_end']);
  });

  it('flashes at once, without a toast, when notifications are not supported', () => {
    const calls: string[] = [];
    deliverNotification({ supported: false, kind: 'plan', toast: () => calls.push('toast'), flash: (k) => calls.push(`flash ${k}`) });
    expect(calls).toEqual(['flash plan']);
  });
});
