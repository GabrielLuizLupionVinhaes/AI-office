import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { EventEnvelope } from '@escritorio-ia/protocol';
import {
  ACCEPTANCE_LOG_ENV, createAcceptanceLog, HIDDEN_WINDOW_ENV, hiddenWindow, oneLine,
} from '../src/main/acceptance.js';
import { createNotifier, notificationDetail, type NotificationKind } from '../src/main/notifications.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-test-'));
  dirs.push(dir);
  return path.join(dir, 'acceptance.log');
}

describe('acceptance hooks', () => {
  it('keeps the window as usual unless ESCRITORIO_HIDDEN_WINDOW is exactly 1', () => {
    expect(hiddenWindow({})).toBe(false);
    for (const value of ['', '0', 'true', 'yes', ' 1', '1 ']) {
      expect(hiddenWindow({ [HIDDEN_WINDOW_ENV]: value })).toBe(false);
    }
    expect(hiddenWindow({ [HIDDEN_WINDOW_ENV]: '1' })).toBe(true);
  });

  it('writes nothing without ESCRITORIO_ACCEPTANCE_LOG (or with a relative path)', () => {
    const writes: string[] = [];
    const append = (file: string, data: string) => { writes.push(`${file}:${data}`); };
    expect(createAcceptanceLog({}, append)).toBeNull();
    expect(createAcceptanceLog({ [ACCEPTANCE_LOG_ENV]: '' }, append)).toBeNull();
    expect(createAcceptanceLog({ [ACCEPTANCE_LOG_ENV]: 'acceptance.log' }, append)).toBeNull();
    // The other variable alone does not turn the log on.
    expect(createAcceptanceLog({ [HIDDEN_WINDOW_ENV]: '1' }, append)).toBeNull();
    expect(writes).toEqual([]);
  });

  it('appends one line per notification shown and per away banner', () => {
    const file = tempFile();
    const log = createAcceptanceLog({ [ACCEPTANCE_LOG_ENV]: file });
    expect(log).not.toBeNull();
    log!.notified('permission', 'pede permissão para Write');
    log!.notifyFailed('turn_end', 'toast\nrecusado');
    log!.flashed('turn_end');
    log!.away('Enquanto você estava fora: 1 terminou.');
    expect(fs.readFileSync(file, 'utf-8')).toBe([
      'NOTIFY permission pede permissão para Write',
      'NOTIFY_FAILED turn_end toast recusado',
      'FLASH turn_end',
      'AWAY Enquanto você estava fora: 1 terminou.',
      '',
    ].join('\n'));
  });

  it('never fails the app when the log cannot be written', () => {
    const log = createAcceptanceLog({ [ACCEPTANCE_LOG_ENV]: path.join(os.tmpdir(), 'x.log') }, () => {
      throw new Error('disco cheio');
    });
    expect(() => log!.away('Enquanto você estava fora: 2 terminaram.')).not.toThrow();
  });

  it('keeps each line single and without tokens', () => {
    const token = 'a'.repeat(64);
    expect(oneLine(`x\r\ny\tz ${token} http://127.0.0.1:1/?token=abc&b=1`))
      .toBe('x y z <oculto> http://127.0.0.1:1/?token=<oculto>&b=1');
    expect(oneLine('a'.repeat(600))).toHaveLength(500);
  });

  it('gives the notifier the kind and the text without the agent name', () => {
    const shown: Array<{ body: string; kind: NotificationKind; detail: string }> = [];
    const notify = createNotifier({
      show: (note, _click, info) => { shown.push({ body: note.body, ...info }); },
      focusWindow: () => {},
      openChat: () => {},
      officeIdOf: () => null,
      focusedKey: () => null,
      windowFocused: () => false,
    });
    const key = { hostAlias: 'vps-a', agentId: 'ag-1' };
    const env = (event: EventEnvelope['event']): EventEnvelope => ({ agentId: 'ag-1', seq: 1, at: 1, event });
    notify(key, env({
      type: 'request',
      request: {
        requestId: 'r1', kind: 'permission', toolName: 'Write', toolUseId: null, displayName: null, description: null,
        input: {}, canPersist: false,
      },
    }), 'teste #2');
    notify(key, env({
      type: 'turn_end', subtype: 'success', isError: false, durationMs: 1, costUsd: null, resultText: null,
    }), 'teste #1');
    expect(shown).toEqual([
      { body: 'teste #2: pede permissão para Write', kind: 'permission', detail: 'pede permissão para Write' },
      { body: 'teste #1: terminou', kind: 'turn_end', detail: 'terminou' },
    ]);
    expect(notificationDetail({ type: 'state', state: 'working' })).toBeNull();
  });
});
