// @vitest-environment happy-dom
import type { AgentEvent, AgentSummary, ClientRequest, EventEnvelope, HostInfo } from '@escritorio-ia/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentKey, EscritorioApi } from '../../src/escritorio/api.js';
import { clearHostInfoCache } from '../../src/escritorio/chat/useAgentChat.js';
import { ChatDrawer, type ChatDrawerProps } from '../../src/escritorio/ChatDrawer.js';

const KEY: AgentKey = { hostAlias: 'vps', agentId: 'a1' };
const env = (seq: number, event: AgentEvent): EventEnvelope => ({ agentId: 'a1', seq, at: seq, event });
const userMsg = (text: string): AgentEvent => ({ type: 'user_message', text, source: 'app' });
const answer = (messageId: string, model: string, text: string): AgentEvent => ({
  type: 'assistant_message',
  messageId,
  model,
  blocks: [{ type: 'text', text }],
  source: 'live',
});

const HOST_INFO: HostInfo = {
  hostname: 'vps',
  user: 'dev',
  isRoot: false,
  serviceVersion: '0.1.0',
  protocolVersion: 1,
  sdkVersion: '1.0.0',
  claudeCodeVersion: null,
  subscriptionType: null,
  models: [
    {
      value: 'default', displayName: 'Padrão (Opus 5.5)', supportsAutoMode: true,
      effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    { value: 'sonnet', displayName: 'Sonnet 5.5', supportsAutoMode: true, effortLevels: ['low', 'medium', 'high'] },
    { value: 'haiku', displayName: 'Haiku 4.5', supportsAutoMode: false, effortLevels: [] },
  ],
  permissionModes: ['default', 'acceptEdits', 'plan', 'auto'],
};

const summary = (over: Partial<AgentSummary> = {}): AgentSummary => ({
  agentId: 'a1',
  name: 'app #1',
  cwd: '/srv/app',
  sessionId: null,
  model: 'default',
  permissionMode: 'default',
  state: 'idle',
  pending: [],
  createdAt: '2026-11-23T00:00:00Z',
  lastActivityAt: '2026-11-23T00:00:00Z',
  lastSeq: 0,
  ...over,
});

type Handler = (key: AgentKey, request: ClientRequest) => unknown;

interface FakeOptions {
  summary?: AgentSummary | null;
  hostInfo?: HostInfo;
  /** Páginas do histórico por `beforeSeq` (`null` = a primeira). */
  pages?: Record<string, { events: EventEnvelope[]; hasMore: boolean }>;
  /** Respostas dos comandos (`agent.send` etc.); o padrão é `{}`. */
  commands?: Handler;
}

/** Um `window.escritorio` falso: pedidos por `request`; eventos ao vivo disparados à mão. */
function fakeApi(opts: FakeOptions = {}) {
  const subs = new Set<(e: EventEnvelope) => void>();
  const request = vi.fn(async (key: AgentKey, req: ClientRequest) => {
    if (req.type === 'host.info') return opts.hostInfo ?? HOST_INFO;
    if (req.type === 'agent.history') {
      const page = (opts.pages ?? { null: { events: [], hasMore: false } })[String(req.beforeSeq)];
      if (!page) throw new Error(`página inesperada: ${req.beforeSeq}`);
      return page;
    }
    return opts.commands ? opts.commands(key, req) : {};
  });
  const api = {
    hosts: { list: async () => [], connect: async () => {}, disconnect: async () => {}, onChange: () => () => {} },
    rooms: { list: async () => [], add: async () => ({}), remove: async () => {}, listDirs: async () => ({}) },
    chat: {
      keyOf: async () => null,
      summaryOf: vi.fn(async () => (opts.summary === undefined ? summary() : opts.summary)),
      request,
      subscribe: (_key: AgentKey, fn: (e: EventEnvelope) => void) => {
        subs.add(fn);
        return () => subs.delete(fn);
      },
      onAgentSummary: () => () => {},
      onResync: () => () => {},
      setFocused: () => {},
    },
    onOpenChat: () => () => {},
  } as unknown as EscritorioApi;
  return {
    api,
    request,
    emit(e: EventEnvelope) {
      for (const fn of subs) fn(e);
    },
    calls: (type: ClientRequest['type']) =>
      request.mock.calls.filter(([, r]) => r.type === type).map(([, r]) => r),
  };
}

function renderDrawer(over: Partial<ChatDrawerProps> = {}) {
  const props: ChatDrawerProps = {
    title: 'app #1',
    room: 'vps · /srv/app',
    offline: false,
    agentKey: KEY,
    isOpen: true,
    widthPx: 480,
    onResizeStart: () => {},
    onClose: () => {},
    ...over,
  };
  return render(<ChatDrawer {...props} />);
}

const composer = () => screen.getByRole('textbox', { name: 'Mensagem' }) as HTMLTextAreaElement;
const optionLabels = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((o) => o.textContent);

describe('ChatDrawer', () => {
  beforeEach(() => clearHostInfoCache());
  afterEach(() => {
    cleanup();
    delete window.escritorio;
  });

  it('shows the header and closes', async () => {
    const fake = fakeApi();
    window.escritorio = fake.api;
    const onClose = vi.fn();
    renderDrawer({ onClose });
    expect(screen.getByText('app #1')).toBeTruthy();
    expect(screen.getByText('vps · /srv/app')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Pronto')).toBeTruthy());
    fireEvent.click(screen.getByTitle('Fechar'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('clicking the title renames the conversation', async () => {
    const fake = fakeApi();
    window.escritorio = fake.api;
    renderDrawer();
    fireEvent.click(screen.getByTestId('chat-title'));
    const input = screen.getByRole('textbox', { name: 'Nome da conversa' }) as HTMLInputElement;
    expect(input.value).toBe('app #1');
    expect(input.maxLength).toBe(60);
    fireEvent.change(input, { target: { value: '  Campanhas  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(fake.calls('agent.rename')).toEqual([{ type: 'agent.rename', agentId: 'a1', name: 'Campanhas' }]),
    );
    expect(screen.queryByRole('textbox', { name: 'Nome da conversa' })).toBeNull();
  });

  it('Esc cancels the rename, and an empty or unchanged name sends nothing', async () => {
    const fake = fakeApi();
    window.escritorio = fake.api;
    renderDrawer();
    const edit = () => screen.getByRole('textbox', { name: 'Nome da conversa' }) as HTMLInputElement;

    fireEvent.click(screen.getByTestId('chat-title'));
    fireEvent.change(edit(), { target: { value: 'Outro' } });
    fireEvent.keyDown(edit(), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Nome da conversa' })).toBeNull();
    expect(screen.getByTestId('chat-title').textContent).toBe('app #1');

    fireEvent.click(screen.getByTestId('chat-title'));
    fireEvent.change(edit(), { target: { value: '   ' } });
    fireEvent.keyDown(edit(), { key: 'Enter' });
    fireEvent.click(screen.getByTestId('chat-title'));
    fireEvent.blur(edit()); // unchanged
    await new Promise((r) => setTimeout(r, 0));
    expect(fake.calls('agent.rename')).toEqual([]);
  });

  it('leaving the name field saves it', async () => {
    const fake = fakeApi();
    window.escritorio = fake.api;
    renderDrawer();
    fireEvent.click(screen.getByTestId('chat-title'));
    const input = screen.getByRole('textbox', { name: 'Nome da conversa' });
    fireEvent.change(input, { target: { value: 'Relatórios' } });
    fireEvent.blur(input);
    await waitFor(() => expect(fake.calls('agent.rename')).toEqual([expect.objectContaining({ name: 'Relatórios' })]));
  });

  it('an old service (no rename yet) gets a clear message instead of the validation text', async () => {
    const fake = fakeApi({
      commands: (_key, req) => {
        if (req.type === 'agent.rename') {
          throw new Error("request.type: Invalid discriminator value. Expected 'host.info' | 'fs.listDirs'");
        }
        return {};
      },
    });
    window.escritorio = fake.api;
    renderDrawer();
    fireEvent.click(screen.getByTestId('chat-title'));
    const input = screen.getByRole('textbox', { name: 'Nome da conversa' });
    fireEvent.change(input, { target: { value: 'Campanhas' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByTestId('chat-error').textContent).toContain(
        'Este servidor ainda não sabe renomear: o serviço dele é atualizado na próxima conexão sem agentes trabalhando.',
      ),
    );
  });

  it('the name is a button (keyboard reachable) and an open name field does not follow a switch to another agent', async () => {
    window.escritorio = fakeApi().api;
    const view = renderDrawer();
    expect(screen.getByTestId('chat-title').tagName).toBe('BUTTON');
    fireEvent.click(screen.getByTestId('chat-title'));
    expect(screen.getByRole('textbox', { name: 'Nome da conversa' })).toBeTruthy();
    view.rerender(
      <ChatDrawer
        title="outro #2"
        room="vps · /srv/app"
        offline={false}
        agentKey={{ hostAlias: 'vps', agentId: 'a2' }}
        isOpen
        widthPx={480}
        onResizeStart={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByRole('textbox', { name: 'Nome da conversa' })).toBeNull();
    expect(screen.getByTestId('chat-title').textContent).toBe('outro #2');
  });

  it('an offline server cannot rename', () => {
    window.escritorio = fakeApi().api;
    renderDrawer({ offline: true });
    fireEvent.click(screen.getByTestId('chat-title'));
    expect(screen.queryByRole('textbox', { name: 'Nome da conversa' })).toBeNull();
  });

  it('sends on Enter and inserts a newline on Shift+Enter', async () => {
    const fake = fakeApi();
    window.escritorio = fake.api;
    renderDrawer();
    await waitFor(() => expect(fake.calls('agent.history')).toHaveLength(1));

    // Shift+Enter: o navegador quebra a linha (nada impede o padrão) e nada é enviado.
    fireEvent.change(composer(), { target: { value: 'linha 1' } });
    expect(fireEvent.keyDown(composer(), { key: 'Enter', shiftKey: true })).toBe(true);
    expect(fake.calls('agent.send')).toHaveLength(0);

    // Enter: envia o texto inteiro (com a quebra de linha) e limpa a caixa.
    fireEvent.change(composer(), { target: { value: 'linha 1\nlinha 2' } });
    expect(fireEvent.keyDown(composer(), { key: 'Enter' })).toBe(false);
    await waitFor(() =>
      expect(fake.calls('agent.send')).toEqual([{ type: 'agent.send', agentId: 'a1', text: 'linha 1\nlinha 2' }]),
    );
    expect(composer().value).toBe('');

    // Enter numa caixa vazia (ou só com espaços) não envia nada; o botão Enviar envia.
    fireEvent.change(composer(), { target: { value: '   ' } });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(fake.calls('agent.send')).toHaveLength(1);
    fireEvent.change(composer(), { target: { value: 'pelo botão' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(fake.calls('agent.send')).toHaveLength(2));
    expect(fake.calls('agent.send')[1]).toMatchObject({ text: 'pelo botão' });
  });

  it('marks messages sent while working as queued until the next turn starts', async () => {
    const fake = fakeApi({ summary: summary({ state: 'working', lastSeq: 1 }) });
    window.escritorio = fake.api;
    renderDrawer();
    await waitFor(() => expect(screen.getByText('Trabalhando')).toBeTruthy());

    act(() => fake.emit(env(2, userMsg('e depois isto'))));
    expect(screen.getByText('e depois isto')).toBeTruthy();
    expect(screen.getByText('na fila')).toBeTruthy();

    act(() => fake.emit(env(3, { type: 'turn_end', subtype: 'success', isError: false, durationMs: 4200, costUsd: null, resultText: null })));
    expect(screen.queryByText('na fila')).toBeNull();
    expect(screen.getByText('concluído em 4,2s')).toBeTruthy();
  });

  it('shows Stop only while working and calls interrupt', async () => {
    const fake = fakeApi({
      summary: summary({ state: 'idle', lastSeq: 1 }),
      // Com o contexto conhecido, a linha da barra aparece mesmo parado: só o estado decide o Parar.
      pages: { null: { events: [env(1, { type: 'context', usedTokens: 1000 })], hasMore: false } },
    });
    window.escritorio = fake.api;
    renderDrawer();
    await waitFor(() => expect(screen.getByText('0% do contexto')).toBeTruthy());
    expect(screen.getByText('Pronto')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Parar' })).toBeNull();

    act(() => fake.emit(env(2, { type: 'state', state: 'working' })));
    expect(screen.getByText('Trabalhando')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Parar' }));
    await waitFor(() => expect(fake.calls('agent.interrupt')).toEqual([{ type: 'agent.interrupt', agentId: 'a1' }]));

    act(() => fake.emit(env(3, { type: 'state', state: 'waiting' })));
    expect(screen.getByText('Esperando você')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Parar' })).toBeNull();
    act(() => fake.emit(env(4, { type: 'state', state: 'sleeping' })));
    expect(screen.getByText('Dormindo')).toBeTruthy();
    act(() => fake.emit(env(5, { type: 'state', state: 'error' })));
    expect(screen.getByText('Erro')).toBeTruthy();
  });

  it('model and mode selectors call setModel and setMode', async () => {
    const fake = fakeApi({ summary: summary({ model: 'default', permissionMode: 'default', lastSeq: 1 }) });
    window.escritorio = fake.api;
    renderDrawer();
    const model = screen.getByRole('combobox', { name: 'Modelo' }) as HTMLSelectElement;
    const mode = screen.getByRole('combobox', { name: 'Modo' }) as HTMLSelectElement;
    await waitFor(() => expect(optionLabels(model)).toEqual(['Padrão (Opus 5.5)', 'Sonnet 5.5', 'Haiku 4.5']));
    expect(model.value).toBe('default');
    expect(optionLabels(mode)).toEqual(['Manual', 'Aceitar edições', 'Plano', 'Auto']);
    expect(mode.value).toBe('default');

    fireEvent.change(model, { target: { value: 'sonnet' } });
    await waitFor(() =>
      expect(fake.calls('agent.setModel')).toEqual([{ type: 'agent.setModel', agentId: 'a1', model: 'sonnet' }]),
    );
    fireEvent.change(mode, { target: { value: 'plan' } });
    await waitFor(() =>
      expect(fake.calls('agent.setMode')).toEqual([{ type: 'agent.setMode', agentId: 'a1', mode: 'plan' }]),
    );

    // O serviço confirma com `settings`: os seletores mostram o que vale agora.
    act(() => fake.emit(env(2, { type: 'settings', model: 'sonnet', permissionMode: 'plan' })));
    expect(model.value).toBe('sonnet');
    expect(mode.value).toBe('plan');
  });

  it('the effort selector lists the levels of the current model and calls setEffort', async () => {
    const fake = fakeApi({ summary: summary({ model: 'default', lastSeq: 1 }) });
    window.escritorio = fake.api;
    renderDrawer();
    const effort = screen.getByRole('combobox', { name: 'Esforço' }) as HTMLSelectElement;
    await waitFor(() =>
      expect(optionLabels(effort)).toEqual(['Padrão', 'Baixo', 'Médio', 'Alto', 'Extra alto', 'Máximo']),
    );
    expect(effort.value).toBe('');
    expect(effort.disabled).toBe(false);

    fireEvent.change(effort, { target: { value: 'high' } });
    await waitFor(() =>
      expect(fake.calls('agent.setEffort')).toEqual([{ type: 'agent.setEffort', agentId: 'a1', effort: 'high' }]),
    );
    act(() => fake.emit(env(2, { type: 'settings', model: 'default', permissionMode: 'default', effort: 'high' })));
    expect(effort.value).toBe('high');

    fireEvent.change(effort, { target: { value: '' } }); // Padrão: volta ao do modelo
    await waitFor(() => expect(fake.calls('agent.setEffort').at(-1)).toMatchObject({ effort: null }));

    // Outro modelo, outros níveis; o nível atual continua à vista mesmo se o modelo não o tiver.
    act(() => fake.emit(env(3, { type: 'settings', model: 'sonnet', permissionMode: 'default', effort: 'max' })));
    expect(optionLabels(effort)).toEqual(['Padrão', 'Baixo', 'Médio', 'Alto', 'Máximo']);
    expect(effort.value).toBe('max');
  });

  it('the effort selector is off for a model without effort and for a service without it', async () => {
    let fake = fakeApi({ summary: summary({ model: 'haiku', lastSeq: 1 }) });
    window.escritorio = fake.api;
    renderDrawer();
    let effort = screen.getByRole('combobox', { name: 'Esforço' }) as HTMLSelectElement;
    await waitFor(() => expect(optionLabels(screen.getByRole('combobox', { name: 'Modelo' }))).toHaveLength(3));
    expect(effort.disabled).toBe(true);
    expect(optionLabels(effort)).toEqual(['Padrão']);
    expect(effort.title).toBe('Este modelo não tem níveis de esforço.');
    cleanup();
    clearHostInfoCache();

    // Serviço 0.1.0 (ainda não atualizado): os modelos não trazem `effortLevels`.
    const oldService: HostInfo = {
      ...HOST_INFO,
      models: HOST_INFO.models.map(({ effortLevels: _drop, ...m }) => m),
    };
    fake = fakeApi({ hostInfo: oldService, summary: summary({ model: 'default', lastSeq: 1 }) });
    window.escritorio = fake.api;
    renderDrawer();
    effort = screen.getByRole('combobox', { name: 'Esforço' }) as HTMLSelectElement;
    await waitFor(() => expect(optionLabels(screen.getByRole('combobox', { name: 'Modelo' }))).toHaveLength(3));
    expect(effort.disabled).toBe(true);
    expect(effort.title).toBe(
      'O serviço deste servidor ainda não tem esforço: ele é atualizado numa próxima conexão sem agentes trabalhando.',
    );
  });

  it('a level chosen on another model can still go back to Padrão on a model without effort', async () => {
    const fake = fakeApi({ summary: summary({ model: 'haiku', effort: 'high', lastSeq: 1 }) });
    window.escritorio = fake.api;
    renderDrawer();
    const effort = screen.getByRole('combobox', { name: 'Esforço' }) as HTMLSelectElement;
    await waitFor(() => expect(optionLabels(screen.getByRole('combobox', { name: 'Modelo' }))).toHaveLength(3));
    expect(effort.disabled).toBe(false);
    expect(optionLabels(effort)).toEqual(['Padrão', 'Alto']);
    fireEvent.change(effort, { target: { value: '' } });
    await waitFor(() =>
      expect(fake.calls('agent.setEffort')).toEqual([{ type: 'agent.setEffort', agentId: 'a1', effort: null }]),
    );
  });

  it('the chat uses the modern (non-pixel) font scope', () => {
    window.escritorio = fakeApi().api;
    renderDrawer();
    expect(screen.getByTestId('chat-drawer').querySelector('.chat-ui')).toBeTruthy();
  });

  it('hides bypass for root and disables Auto for models without it', async () => {
    const withBypass: HostInfo = {
      ...HOST_INFO,
      permissionModes: ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'],
    };

    // Root: nunca oferece bypassPermissions, mesmo que o serviço o liste.
    let fake = fakeApi({ hostInfo: { ...withBypass, isRoot: true }, summary: summary({ model: 'haiku', lastSeq: 1 }) });
    window.escritorio = fake.api;
    renderDrawer();
    let mode = screen.getByRole('combobox', { name: 'Modo' });
    await waitFor(() => expect(optionLabels(screen.getByRole('combobox', { name: 'Modelo' }))).toHaveLength(3));
    expect(optionLabels(mode)).toEqual(['Manual', 'Aceitar edições', 'Plano', 'Auto']);
    // O modelo atual (haiku) não tem o modo Auto.
    expect((within(mode).getByRole('option', { name: 'Auto' }) as HTMLOptionElement).disabled).toBe(true);
    expect((within(mode).getByRole('option', { name: 'Plano' }) as HTMLOptionElement).disabled).toBe(false);
    cleanup();
    clearHostInfoCache();

    // Sem root e com o modo na lista do serviço, ele aparece; Auto vale para um modelo que o tem.
    fake = fakeApi({ hostInfo: withBypass, summary: summary({ model: 'sonnet', lastSeq: 1 }) });
    window.escritorio = fake.api;
    renderDrawer();
    mode = screen.getByRole('combobox', { name: 'Modo' });
    await waitFor(() => expect(optionLabels(mode)).toContain('Ignorar permissões'));
    expect((within(mode).getByRole('option', { name: 'Auto' }) as HTMLOptionElement).disabled).toBe(false);
  });

  it('shows the real model under each answer', async () => {
    const fake = fakeApi({
      summary: summary({ lastSeq: 4 }),
      pages: {
        null: {
          events: [
            env(1, userMsg('oi')),
            env(2, answer('m1', 'claude-opus-5-5-20261101', 'Resposta do **Opus**')),
            env(3, answer('m2', 'claude-sonnet-5-5-20261001', 'Resposta do Sonnet')),
            env(4, { type: 'notice', level: 'warn', code: 'api_retry', message: 'Tentando de novo a API.' }),
          ],
          hasMore: false,
        },
      },
    });
    window.escritorio = fake.api;
    renderDrawer();
    await waitFor(() => expect(screen.getByText('Resposta do Sonnet')).toBeTruthy());
    expect(screen.getByText('oi')).toBeTruthy();
    expect(screen.getByText('Opus').tagName).toBe('STRONG'); // Markdown
    expect(screen.getByText('claude-opus-5-5-20261101')).toBeTruthy();
    expect(screen.getByText('claude-sonnet-5-5-20261001')).toBeTruthy();
    expect(screen.getByText('Tentando de novo a API.')).toBeTruthy();
  });

  it('shows the context used against the window of the answering model', async () => {
    const fake = fakeApi({
      summary: summary({ lastSeq: 2 }),
      pages: {
        null: {
          events: [env(1, answer('m1', 'claude-opus-5-5', 'oi')), env(2, { type: 'context', usedTokens: 250_000 })],
          hasMore: false,
        },
      },
    });
    window.escritorio = fake.api;
    renderDrawer();
    await waitFor(() => expect(screen.getByText('25% do contexto')).toBeTruthy());

    // Haiku 4.5: janela de 200 000.
    act(() => fake.emit(env(3, answer('m2', 'claude-haiku-4-5-20251001', 'curta'))));
    act(() => fake.emit(env(4, { type: 'context', usedTokens: 50_000 })));
    expect(screen.getByText('25% do contexto')).toBeTruthy();
    act(() => fake.emit(env(5, { type: 'context', usedTokens: 150_000 })));
    expect(screen.getByText('75% do contexto')).toBeTruthy();
  });

  it('disables the composer when the host is offline', async () => {
    const fake = fakeApi({ summary: summary({ state: 'working', lastSeq: 1 }) });
    window.escritorio = fake.api;
    renderDrawer({ offline: true });
    await waitFor(() => expect(fake.api.chat.summaryOf).toHaveBeenCalled());
    expect(screen.getByText('Servidor offline')).toBeTruthy();
    expect(composer().disabled).toBe(true);
    expect(composer().placeholder).toBe('Servidor offline — reconectando…');
    expect((screen.getByRole('button', { name: 'Enviar' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Parar' })).toBeNull();
    expect((screen.getByRole('combobox', { name: 'Modelo' }) as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole('combobox', { name: 'Modo' }) as HTMLSelectElement).disabled).toBe(true);

    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(fake.calls('agent.send')).toHaveLength(0);
  });

  it('shows a failed command and keeps the text', async () => {
    const fake = fakeApi({
      commands: (_key, req) => {
        if (req.type === 'agent.send') throw new Error('vps: servidor não conectado.');
        return {};
      },
    });
    window.escritorio = fake.api;
    renderDrawer();
    fireEvent.change(composer(), { target: { value: 'importante' } });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('vps: servidor não conectado.'));
    expect(composer().value).toBe('importante');
  });

  describe('switching agents with the drawer open', () => {
    const KEY_B: AgentKey = { hostAlias: 'vps', agentId: 'b2' };
    const drawerFor = (agentKey: AgentKey) => (
      <ChatDrawer
        title={agentKey.agentId}
        room="vps · /srv/app"
        offline={false}
        agentKey={agentKey}
        isOpen
        widthPx={480}
        onResizeStart={() => {}}
        onClose={() => {}}
      />
    );

    afterEach(() => vi.restoreAllMocks());

    it('starts the new agent with an empty box', async () => {
      const fake = fakeApi();
      window.escritorio = fake.api;
      const { rerender } = render(drawerFor(KEY));
      await waitFor(() => expect(fake.calls('agent.history')).toHaveLength(1));
      fireEvent.change(composer(), { target: { value: 'rascunho para A' } });

      rerender(drawerFor(KEY_B));
      expect(composer().value).toBe('');
      // Enter no B não manda o rascunho do A para ninguém.
      fireEvent.keyDown(composer(), { key: 'Enter' });
      expect(fake.calls('agent.send')).toHaveLength(0);
    });

    it('a failed send to the previous agent never fills the new box', async () => {
      let rejectSend!: (e: Error) => void;
      const fake = fakeApi({
        commands: (_key, req) =>
          req.type === 'agent.send' ? new Promise((_, reject) => (rejectSend = reject)) : {},
      });
      window.escritorio = fake.api;
      const { rerender } = render(drawerFor(KEY));
      fireEvent.change(composer(), { target: { value: 'para A' } });
      fireEvent.keyDown(composer(), { key: 'Enter' });
      await waitFor(() => expect(fake.calls('agent.send')).toEqual([{ type: 'agent.send', agentId: 'a1', text: 'para A' }]));

      rerender(drawerFor(KEY_B));
      await act(async () => rejectSend(new Error('vps: servidor não conectado.')));
      expect(composer().value).toBe('');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('opens the new agent scrolled to the end', async () => {
      // Sem layout no happy-dom: a lista tem 1000 px de conteúdo e 200 px visíveis.
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1000);
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
      const fake = fakeApi({
        summary: summary({ lastSeq: 2 }),
        pages: { null: { events: [env(1, userMsg('um')), env(2, userMsg('dois'))], hasMore: false } },
      });
      window.escritorio = fake.api;
      const { rerender } = render(drawerFor(KEY));
      await waitFor(() => expect(screen.getByText('dois')).toBeTruthy());

      // O usuário rolou para o meio da conversa do A.
      const listA = screen.getByRole('log', { name: 'Mensagens' });
      listA.scrollTop = 300;
      fireEvent.scroll(listA);

      rerender(drawerFor(KEY_B));
      await waitFor(() => expect(fake.calls('agent.history')).toHaveLength(2));
      await waitFor(() => expect(screen.getByText('dois')).toBeTruthy());
      expect(screen.getByRole('log', { name: 'Mensagens' }).scrollTop).toBe(1000);
    });
  });

  it('loads older history at the top', async () => {
    const fake = fakeApi({
      summary: summary({ lastSeq: 201 }),
      pages: {
        null: { events: [env(201, userMsg('nova'))], hasMore: true },
        201: { events: [env(200, userMsg('velha'))], hasMore: false },
      },
    });
    window.escritorio = fake.api;
    renderDrawer();
    await waitFor(() => expect(screen.getByText('nova')).toBeTruthy());
    expect(fake.calls('agent.history')).toHaveLength(1);

    const list = screen.getByRole('log', { name: 'Mensagens' });
    list.scrollTop = 0;
    fireEvent.scroll(list);
    await waitFor(() => expect(screen.getByText('velha')).toBeTruthy());
    expect(fake.calls('agent.history')[1]).toEqual({ type: 'agent.history', agentId: 'a1', beforeSeq: 201, limit: 200 });
    const texts = within(list)
      .getAllByText(/velha|nova/)
      .map((el) => el.textContent);
    expect(texts).toEqual(['velha', 'nova']);

    // Nada mais antes: rolar de novo ao topo não pede outra página.
    fireEvent.scroll(list);
    await new Promise((r) => setTimeout(r, 20));
    expect(fake.calls('agent.history')).toHaveLength(2);
  });
});
