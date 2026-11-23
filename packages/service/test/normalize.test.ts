import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { cleanUserText, normalizeSdkMessage, toolResultText } from '../src/normalize.js';
import {
  sdkApiRetry, sdkAssistant, sdkInit, sdkResult, sdkStateChanged, sdkTextDelta, sdkToolResult,
} from './helpers/sdkFixtures.js';

describe('normalizeSdkMessage', () => {
  it('maps init to a session event', () => {
    expect(normalizeSdkMessage(sdkInit('sess-1'))).toEqual([{ type: 'session', sessionId: 'sess-1' }]);
  });

  it('maps text deltas with the api message id', () => {
    expect(normalizeSdkMessage(sdkTextDelta('msg_1', 'Olá'))).toEqual([
      { type: 'assistant_delta', messageId: 'msg_1', text: 'Olá' },
    ]);
  });

  it('a text delta without api_message_id gets an empty message id', () => {
    const { api_message_id: _, ...withoutId } = sdkTextDelta('msg_1', 'Olá') as unknown as Record<string, unknown>;
    expect(normalizeSdkMessage(withoutId as unknown as SDKMessage)).toEqual([
      { type: 'assistant_delta', messageId: '', text: 'Olá' },
    ]);
  });

  it('ignores subagent deltas', () => {
    expect(normalizeSdkMessage(sdkTextDelta('msg_1', 'x', 'toolu_9'))).toEqual([]);
  });

  it('maps an assistant message and its context usage', () => {
    const msg = sdkAssistant(
      'msg_2', 'claude-haiku-5-5',
      [
        { type: 'text', text: 'oi' },
        { type: 'thinking', thinking: '' },
        { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
      ],
      { input_tokens: 2, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 5 },
    );
    expect(normalizeSdkMessage(msg)).toEqual([
      {
        type: 'assistant_message', messageId: 'msg_2', model: 'claude-haiku-5-5', source: 'live',
        blocks: [
          { type: 'text', text: 'oi' },
          { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
        ],
      },
      { type: 'context', usedTokens: 37 },
    ]);
  });

  it('maps tool results and truncates long content', () => {
    const [ev] = normalizeSdkMessage(sdkToolResult('toolu_1', 'a'.repeat(25000), true));
    expect(ev.type).toBe('tool_result');
    if (ev.type !== 'tool_result') throw new Error('unreachable');
    expect(ev.toolUseId).toBe('toolu_1');
    expect(ev.isError).toBe(true);
    expect(ev.content.endsWith('… (truncado)')).toBe(true);
    expect(ev.content.length).toBeLessThanOrEqual(20000 + '… (truncado)'.length);
  });

  it('maps result success and interrupt', () => {
    expect(normalizeSdkMessage(sdkResult('success', 'pronto'))).toEqual([
      { type: 'turn_end', subtype: 'success', isError: false, durationMs: 1200, costUsd: 0.01, resultText: 'pronto' },
    ]);
    const [ev] = normalizeSdkMessage(sdkResult('error_during_execution'));
    expect(ev).toMatchObject({ type: 'turn_end', subtype: 'error_during_execution', isError: true, resultText: null });
  });

  it('maps running to working and ignores idle and requires_action', () => {
    expect(normalizeSdkMessage(sdkStateChanged('running'))).toEqual([{ type: 'state', state: 'working' }]);
    expect(normalizeSdkMessage(sdkStateChanged('idle'))).toEqual([]);
    expect(normalizeSdkMessage(sdkStateChanged('requires_action'))).toEqual([]);
  });

  it('maps api_retry to a warn notice', () => {
    expect(normalizeSdkMessage(sdkApiRetry())).toEqual([
      { type: 'notice', level: 'warn', code: 'api_retry', message: 'A API pediu uma nova tentativa; continuando…' },
    ]);
  });
});

describe('toolResultText', () => {
  it('joins text blocks and labels images', () => {
    expect(toolResultText([{ type: 'text', text: 'a' }, { type: 'image', source: {} }, { type: 'text', text: 'b' }])).toBe('a\n[imagem]\nb');
  });
});

describe('cleanUserText', () => {
  it('labels IDE tags', () => {
    expect(cleanUserText('<ide_opened_file>The user opened the file /root/a.ts in the IDE.</ide_opened_file> corrige'))
      .toBe('[IDE: arquivo aberto /root/a.ts] corrige');
    expect(cleanUserText('<ide_selection>x</ide_selection> y')).toBe('[contexto da IDE] y');
  });
});
