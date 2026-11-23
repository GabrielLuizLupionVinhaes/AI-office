import type { SDKSessionInfo, SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';
import { importHistory, listOldSessions } from '../src/sessions.js';
import { createFakeSdk } from './helpers/fakeSdk.js';

const info = (over: Partial<SDKSessionInfo> & { sessionId: string }): SDKSessionInfo =>
  ({ summary: '', lastModified: 1000, ...over }) as SDKSessionInfo;

const msg = (type: 'user' | 'assistant', message: unknown, uuid: string): SessionMessage =>
  ({ type, uuid, session_id: 's', message, parent_tool_use_id: null }) as unknown as SessionMessage;

describe('listOldSessions', () => {
  it('asks the SDK without other worktrees and with paging', async () => {
    const fake = createFakeSdk();
    const spy = vi.spyOn(fake.sdk, 'listSessions');
    fake.sessions = [info({ sessionId: 'a', summary: 'A', fileSize: 10, gitBranch: 'main', lastModified: 5 })];
    const result = await listOldSessions(fake.sdk, '/proj', 0, 10);
    expect(spy).toHaveBeenCalledWith({ dir: '/proj', offset: 0, limit: 10, includeWorktrees: false });
    expect(result.sessions).toEqual([
      { sessionId: 'a', title: 'A', lastModified: 5, fileSize: 10, gitBranch: 'main' },
    ]);
  });

  it('falls back through the title fields', async () => {
    const fake = createFakeSdk();
    fake.sessions = [
      info({ sessionId: '1', customTitle: 'Custom', summary: 'S', firstPrompt: 'F' }),
      info({ sessionId: '2', summary: 'S', firstPrompt: 'F' }),
      info({ sessionId: '3', summary: undefined as unknown as string, firstPrompt: 'F' }),
      info({ sessionId: '4', summary: undefined as unknown as string }),
    ];
    const { sessions } = await listOldSessions(fake.sdk, '/proj', 0, 10);
    expect(sessions.map((s) => s.title)).toEqual(['Custom', 'S', 'F', '(sem título)']);
    expect(sessions[0]).toMatchObject({ fileSize: null, gitBranch: null });
  });

  it('hasMore is true when the page is full', async () => {
    const fake = createFakeSdk();
    fake.sessions = [info({ sessionId: '1' }), info({ sessionId: '2' }), info({ sessionId: '3' })];
    expect((await listOldSessions(fake.sdk, '/p', 0, 2)).hasMore).toBe(true);
    expect((await listOldSessions(fake.sdk, '/p', 2, 2)).hasMore).toBe(false);
  });
});

describe('importHistory', () => {
  it('importHistory keeps the last N messages, cleans IDE tags and ends with a notice', async () => {
    const fake = createFakeSdk();
    const spy = vi.spyOn(fake.sdk, 'getSessionMessages');
    fake.history.set('sess', [
      msg('user', { role: 'user', content: 'muito antiga' }, 'u0'),
      msg('user', {
        role: 'user',
        content: [{ type: 'text', text: '<ide_opened_file>The user opened the file /x/a.ts in the IDE.</ide_opened_file>Oi' }],
      }, 'u1'),
      msg('assistant', {
        id: 'm1', model: 'opus', role: 'assistant',
        content: [{ type: 'text', text: 'Olá' }, { type: 'tool_use', id: 't1', name: 'Read', input: { f: 1 } }],
      }, 'a1'),
      msg('user', {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 't1', content: 'conteúdo', is_error: false }],
      }, 'u2'),
    ]);
    const events = await importHistory(fake.sdk, 'sess', '/proj', 3);
    expect(spy).toHaveBeenCalledWith('sess', { dir: '/proj' });
    expect(events).toEqual([
      { type: 'user_message', text: '[IDE: arquivo aberto /x/a.ts]Oi', source: 'history' },
      {
        type: 'assistant_message', messageId: 'm1', model: 'opus', source: 'history',
        blocks: [{ type: 'text', text: 'Olá' }, { type: 'tool_use', id: 't1', name: 'Read', input: { f: 1 } }],
      },
      { type: 'tool_result', toolUseId: 't1', isError: false, content: 'conteúdo' },
      { type: 'notice', level: 'info', code: 'history_imported', message: '3 mensagens anteriores importadas.' },
    ]);
  });
});
