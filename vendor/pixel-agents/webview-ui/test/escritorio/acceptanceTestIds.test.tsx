// @vitest-environment happy-dom
// O contrato com o roteiro de aceite (tools/acceptance): os `data-testid` e atributos que ele lê e clica, e os
// próprios leitores dele (readChatItems, readDrawer, readRoomModal) rodando sobre os componentes de verdade.
import type { AgentSummary, ClientRequest, EventEnvelope, HostInfo } from '@escritorio-ia/protocol';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  readChatItems,
  readDrawer,
  readRoomModal,
} from '../../../../../tools/acceptance/lib/ui.mjs';
import type { AgentKey, EscritorioApi, HostView } from '../../src/escritorio/api.js';
import { AwayBanner } from '../../src/escritorio/AwayBanner.js';
import { clearHostInfoCache } from '../../src/escritorio/chat/useAgentChat.js';
import type { ChatItem } from '../../src/escritorio/chat/chatReducer.js';
import { MessageList } from '../../src/escritorio/chat/MessageList.js';
import { ChatDrawer } from '../../src/escritorio/ChatDrawer.js';
import { HostChips } from '../../src/escritorio/HostsBar.js';
import { PasswordForm } from '../../src/escritorio/PasswordDialog.js';
import { RoomModal } from '../../src/escritorio/RoomModal.js';

const byId = (id: string) => document.querySelectorAll(`[data-testid="${id}"]`);

const HOST: HostView = {
  alias: 'vps-API',
  hostName: 'vps',
  user: 'root',
  status: { state: 'needs_password', message: 'Digite a senha do servidor.', deferredUpdate: false, serviceVersion: null },
  inUse: true,
  rememberedPassword: false,
};

const HOST_INFO: HostInfo = {
  hostname: 'vps',
  user: 'root',
  isRoot: true,
  serviceVersion: '0.1.0',
  protocolVersion: 1,
  sdkVersion: '1.0.0',
  claudeCodeVersion: null,
  subscriptionType: null,
  models: [
    { value: 'default', displayName: 'Padrão (Opus 5.5)', supportsAutoMode: true },
    { value: 'sonnet', displayName: 'Sonnet 5.5', supportsAutoMode: true },
  ],
  permissionModes: ['default', 'acceptEdits', 'plan', 'auto'],
} as HostInfo;

function summary(): AgentSummary {
  return {
    agentId: 'ag-1', name: 'teste #1', cwd: '/root/escritorio-ia-teste', sessionId: null, model: 'sonnet',
    permissionMode: 'plan', state: 'working', pending: [], createdAt: '2026-11-23T00:00:00.000Z',
    lastActivityAt: '2026-11-23T00:00:00.000Z', lastSeq: 0,
  };
}

/** Um `window.escritorio` mínimo para a gaveta e os modais. */
function fakeApi(): EscritorioApi {
  return {
    hosts: {
      list: vi.fn(async () => [HOST]),
      connect: vi.fn(async () => {}),
      disconnect: vi.fn(async () => {}),
      onChange: () => () => {},
    },
    rooms: {
      list: vi.fn(async () => []),
      add: vi.fn(),
      remove: vi.fn(),
      listDirs: vi.fn(),
      launch: vi.fn(),
      listSessions: vi.fn(),
      importSession: vi.fn(),
      agentCounts: vi.fn(async () => ({})),
    },
    chat: {
      keyOf: vi.fn(async () => null),
      summaryOf: vi.fn(async () => summary()),
      request: vi.fn(async (_key: AgentKey, req: ClientRequest) => {
        if (req.type === 'host.info') return HOST_INFO;
        if (req.type === 'agent.history') return { events: [] as EventEnvelope[], hasMore: false };
        return {};
      }) as EscritorioApi['chat']['request'],
      subscribe: () => () => {},
      onAgentSummary: () => () => {},
      onResync: () => () => {},
      setFocused: () => {},
    },
    onOpenChat: () => () => {},
    away: {
      get: vi.fn(async () => 'Enquanto você estava fora: 1 terminou.'),
      dismiss: vi.fn(),
      onChange: () => () => {},
    },
  };
}

describe('acceptance runner contract', () => {
  afterEach(() => {
    cleanup();
    delete window.escritorio;
    clearHostInfoCache();
  });

  it('marks every chat item kind and lets the runner read them in order', () => {
    const items: ChatItem[] = [
      { kind: 'user', seq: 1, text: 'Crie o arquivo', source: 'app', queued: true },
      {
        kind: 'assistant', seq: 2, messageId: 'm1', model: 'claude-sonnet-5-5', text: '1\n2\n3', thinking: 'pensando 42',
        streaming: true, toolUseIds: [],
      },
      {
        kind: 'tool', seq: 3, toolUseId: 't1', name: 'Write', input: { file_path: '/x/a.txt', content: 'ok\n' },
        result: { isError: false, content: 'feito' },
      },
      {
        kind: 'request', seq: 4, outcome: null,
        request: {
          requestId: 'r9', kind: 'permission', toolName: 'Write', toolUseId: 't1', displayName: null, description: null,
          input: { file_path: '/x/a.txt', content: 'ok\n' }, canPersist: false,
        },
      },
      { kind: 'turn', seq: 5, subtype: 'success', isError: false, durationMs: 1000, costUsd: null },
      { kind: 'notice', seq: 6, level: 'warn', message: 'aviso' },
    ];
    render(
      <MessageList
        items={items}
        firstSeq={1}
        hasMoreHistory={false}
        loadError={null}
        onLoadOlder={async () => {}}
        onRespond={async () => {}}
      />,
    );
    const read = readChatItems();
    expect(read.map((i) => i.kind)).toEqual([
      'chat-user', 'chat-assistant', 'tool-card', 'request-card', 'chat-turn', 'chat-notice',
    ]);
    // The user's text without the "na fila" label; the answer without the thinking and the model id.
    expect(read[0]).toMatchObject({ text: 'Crie o arquivo', queued: true });
    expect(read[1]).toMatchObject({ streaming: true });
    expect(read[1]!.text.match(/\d+/g)).toEqual(['1', '2', '3']);
    // Edit/Write cards start open: the diff is there.
    expect(read[2]).toMatchObject({ tool: 'Write', done: true, error: false, hasDiff: true });
    expect(read[3]).toMatchObject({ requestKind: 'permission', requestId: 'r9', outcome: '' });
    expect(read[4]).toMatchObject({ error: false });
    const card = document.querySelector('[data-testid="request-card"][data-request-id="r9"]')!;
    for (const id of ['request-allow', 'request-allow-session', 'request-deny']) {
      expect(card.querySelectorAll(`[data-testid="${id}"]`)).toHaveLength(1);
    }
  });

  it('marks the hosts bar chip and the password form', () => {
    render(
      <>
        <HostChips hosts={[HOST]} onChip={() => {}} />
        <PasswordForm
          alias="vps-API"
          message="Digite a senha do servidor."
          value=""
          remember={false}
          onValue={() => {}}
          onRemember={() => {}}
          onSubmit={() => {}}
          onCancel={() => {}}
        />
      </>,
    );
    const chip = document.querySelector('[data-testid="host-chip"]')!;
    expect(chip.getAttribute('data-host')).toBe('vps-API');
    expect(chip.getAttribute('data-state')).toBe('needs_password');
    for (const id of ['password-input', 'password-remember', 'password-submit', 'password-cancel', 'password-message']) {
      expect(byId(id)).toHaveLength(1);
    }
    expect((byId('password-input')[0] as HTMLInputElement).type).toBe('password');
    expect((byId('password-submit')[0] as HTMLButtonElement).type).toBe('submit');
  });

  it('marks the room modal and the runner reads its step', async () => {
    window.escritorio = fakeApi();
    render(<RoomModal isOpen onClose={() => {}} />);
    await waitFor(() => expect(readRoomModal()?.hosts).toEqual(['vps-API']));
    expect(readRoomModal()).toMatchObject({ step: 'choose', path: '', error: null });
    for (const id of ['room-host', 'room-path-input', 'room-path-use', 'room-name', 'room-cancel', 'room-save']) {
      expect(byId(id)).toHaveLength(1);
    }
  });

  it('marks the chat drawer, its header and the composer', async () => {
    window.escritorio = fakeApi();
    const key = { hostAlias: 'vps-API', agentId: 'ag-1' };
    render(
      <ChatDrawer
        title="teste #1"
        room="vps-API · /root/escritorio-ia-teste"
        offline={false}
        agentKey={key}
        isOpen
        widthPx={480}
        onResizeStart={() => {}}
        onClose={() => {}}
      />,
    );
    await waitFor(() => expect(readDrawer()?.model).toBe('sonnet'));
    expect(readDrawer()).toMatchObject({
      key: 'vps-API/ag-1', open: true, title: 'teste #1', state: 'working', offline: false, mode: 'plan',
      modelDisabled: false, inputDisabled: false, error: null,
    });
    for (const id of ['chat-close', 'chat-model', 'chat-mode', 'chat-stop', 'chat-input', 'chat-send', 'chat-messages']) {
      expect(byId(id)).toHaveLength(1);
    }
  });

  it('marks the away banner', async () => {
    window.escritorio = fakeApi();
    render(<AwayBanner />);
    await waitFor(() => expect(byId('away-text')[0]?.textContent).toBe('Enquanto você estava fora: 1 terminou.'));
    expect(byId('away-banner')).toHaveLength(1);
    expect(byId('away-dismiss')).toHaveLength(1);
  });
});
