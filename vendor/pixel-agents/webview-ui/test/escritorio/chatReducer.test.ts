import type { AgentEvent, AgentSummary, EventEnvelope, PendingRequest } from '@escritorio-ia/protocol';
import { describe, expect, it } from 'vitest';

import {
  type ChatAction,
  type ChatItem,
  chatReducer,
  type ChatState,
  initialChatState,
} from '../../src/escritorio/chat/chatReducer.js';

const env = (seq: number, event: AgentEvent): EventEnvelope => ({ agentId: 'a1', seq, at: 1000 + seq, event });
const live = (seq: number, event: AgentEvent): ChatAction => ({ type: 'live', envelope: env(seq, event) });
const history = (events: EventEnvelope[], hasMore = false): ChatAction => ({ type: 'history', events, hasMore });
const run = (actions: ChatAction[], from: ChatState = initialChatState): ChatState =>
  actions.reduce(chatReducer, from);

const delta = (messageId: string, text: string): AgentEvent => ({ type: 'assistant_delta', messageId, text });
const userMsg = (text: string): AgentEvent => ({ type: 'user_message', text, source: 'app' });
const answer = (messageId: string, blocks: Extract<AgentEvent, { type: 'assistant_message' }>['blocks']): AgentEvent => ({
  type: 'assistant_message',
  messageId,
  model: 'claude-opus-5-5',
  blocks,
  source: 'live',
});
const toolUse = (id: string, name = 'Bash') => ({ type: 'tool_use' as const, id, name, input: { command: 'ls' } });
const result = (toolUseId: string, content = 'ok'): AgentEvent => ({ type: 'tool_result', toolUseId, isError: false, content });
const turnEnd = (): AgentEvent => ({
  type: 'turn_end',
  subtype: 'success',
  isError: false,
  durationMs: 2500,
  costUsd: 0.01,
  resultText: null,
});
const pending = (requestId: string): PendingRequest => ({
  requestId,
  kind: 'permission',
  toolName: 'Bash',
  toolUseId: 't1',
  displayName: null,
  description: null,
  input: { command: 'rm -rf build' },
  canPersist: true,
});
const summary = (over: Partial<AgentSummary> = {}): AgentSummary => ({
  agentId: 'a1',
  name: 'app',
  cwd: '/srv/app',
  sessionId: null,
  model: 'claude-sonnet-5',
  permissionMode: 'default',
  state: 'idle',
  pending: [],
  createdAt: '2026-11-23T00:00:00Z',
  lastActivityAt: '2026-11-23T00:00:00Z',
  lastSeq: 0,
  ...over,
});

const kinds = (s: ChatState) => s.items.map((i) => i.kind);
const assistants = (s: ChatState) =>
  s.items.filter((i): i is Extract<ChatItem, { kind: 'assistant' }> => i.kind === 'assistant');
const tools = (s: ChatState) => s.items.filter((i): i is Extract<ChatItem, { kind: 'tool' }> => i.kind === 'tool');
const requests = (s: ChatState) =>
  s.items.filter((i): i is Extract<ChatItem, { kind: 'request' }> => i.kind === 'request');
const users = (s: ChatState) => s.items.filter((i): i is Extract<ChatItem, { kind: 'user' }> => i.kind === 'user');

describe('chatReducer', () => {
  it('streams deltas into one assistant bubble and finalizes it', () => {
    const streaming = run([live(1, delta('msg_1', 'Olá')), live(2, delta('msg_1', ', mundo'))]);
    expect(streaming.items).toEqual([
      {
        kind: 'assistant',
        seq: 1,
        messageId: 'msg_1',
        model: null,
        text: 'Olá, mundo',
        thinking: '',
        streaming: true,
        toolUseIds: [],
      },
    ]);

    const done = run(
      [live(3, answer('msg_1', [{ type: 'thinking', text: 'pensando' }, { type: 'text', text: 'Olá, mundo!' }]))],
      streaming,
    );
    expect(done.items).toEqual([
      {
        kind: 'assistant',
        seq: 1,
        messageId: 'msg_1',
        model: 'claude-opus-5-5',
        text: 'Olá, mundo!',
        thinking: 'pensando',
        streaming: false,
        toolUseIds: [],
      },
    ]);
    expect(done.lastSeq).toBe(3);
    expect(done.firstSeq).toBe(1);
  });

  it('groups deltas without a message id into the in-progress bubble', () => {
    const s = run([live(1, delta('', 'Um')), live(2, delta('', ' dois')), live(3, delta('', ' três'))]);
    expect(assistants(s)).toHaveLength(1);
    expect(assistants(s)[0]).toMatchObject({ text: 'Um dois três', streaming: true });

    // A resposta final adota a bolha em andamento: continua uma só.
    const done = run([live(4, answer('msg_9', [{ type: 'text', text: 'Um dois três.' }]))], s);
    expect(assistants(done)).toHaveLength(1);
    expect(assistants(done)[0]).toMatchObject({ messageId: 'msg_9', text: 'Um dois três.', streaming: false });

    // Trechos sem id também se juntam a uma bolha em andamento que já tem id.
    const mixed = run([live(1, delta('msg_2', 'A')), live(2, delta('', 'B'))]);
    expect(assistants(mixed)).toHaveLength(1);
    expect(assistants(mixed)[0]!.text).toBe('AB');
  });

  it('merges assistant messages split per content block into one bubble', () => {
    const s = run([
      live(1, answer('msg_1', [{ type: 'thinking', text: 'plano' }])),
      live(2, delta('msg_1', 'Vou ')),
      live(3, delta('msg_1', 'listar.')),
      live(4, answer('msg_1', [{ type: 'text', text: 'Vou listar.' }])),
      live(5, answer('msg_1', [toolUse('t1')])),
    ]);
    expect(assistants(s)).toHaveLength(1);
    expect(assistants(s)[0]).toMatchObject({
      messageId: 'msg_1',
      thinking: 'plano',
      text: 'Vou listar.',
      streaming: false,
      toolUseIds: ['t1'],
    });
    expect(kinds(s)).toEqual(['assistant', 'tool']);
  });

  it('links tool_use blocks to their results', () => {
    const s = run([
      live(1, answer('msg_1', [{ type: 'text', text: 'Vejamos.' }, toolUse('t1'), toolUse('t2', 'Read')])),
      live(2, result('t1', 'a.txt')),
      live(3, result('sub_7', 'de um subagente')),
    ]);
    expect(assistants(s)[0]!.toolUseIds).toEqual(['t1', 't2']);
    expect(tools(s)).toEqual([
      { kind: 'tool', seq: 1, toolUseId: 't1', name: 'Bash', input: { command: 'ls' }, result: { isError: false, content: 'a.txt' } },
      { kind: 'tool', seq: 1, toolUseId: 't2', name: 'Read', input: { command: 'ls' }, result: null },
    ]);
    // O resultado sem item (subagente) é ignorado: nada novo aparece.
    expect(kinds(s)).toEqual(['assistant', 'tool', 'tool']);
  });

  it('request then request_resolved sets the outcome', () => {
    const asked = run([live(1, { type: 'request', request: pending('r1') })]);
    expect(requests(asked)).toEqual([{ kind: 'request', seq: 1, request: pending('r1'), outcome: null }]);
    const resolved = run([live(2, { type: 'request_resolved', requestId: 'r1', outcome: 'allowed' })], asked);
    expect(requests(resolved)).toEqual([{ kind: 'request', seq: 1, request: pending('r1'), outcome: 'allowed' }]);
  });

  it('turn_end closes streaming and clears queued flags', () => {
    const s = run([
      live(1, userMsg('primeira')),
      live(2, { type: 'state', state: 'working' }),
      live(3, delta('msg_1', 'Trabalhando')),
      live(4, userMsg('e mais isto')),
    ]);
    expect(users(s).map((u) => u.queued)).toEqual([false, true]);
    expect(assistants(s)[0]!.streaming).toBe(true);

    const ended = run([live(5, turnEnd())], s);
    expect(users(ended).map((u) => u.queued)).toEqual([false, false]);
    expect(assistants(ended)[0]!.streaming).toBe(false);
    expect(ended.items.at(-1)).toEqual({
      kind: 'turn',
      seq: 5,
      subtype: 'success',
      isError: false,
      durationMs: 2500,
      costUsd: 0.01,
    });

    // Esperando você (um pedido aberto) também põe a mensagem na fila.
    const waiting = run([live(6, { type: 'state', state: 'waiting' }), live(7, userMsg('outra'))], ended);
    expect(users(waiting).at(-1)!.queued).toBe(true);
  });

  it('a crash or a service restart without turn_end closes the bubble; the next answer gets its own', () => {
    // O CLI caiu no meio da resposta: aviso + `error`, sem turn_end. Uma mensagem enviada antes também saiu da fila.
    const crashed = run([
      live(1, userMsg('q1')),
      live(2, { type: 'state', state: 'working' }),
      live(3, delta('msg_1', 'parcial velho')),
      live(4, userMsg('na fila')),
      live(5, { type: 'notice', level: 'error', code: 'process_error', message: 'O processo terminou.' }),
      live(6, { type: 'state', state: 'error' }),
    ]);
    expect(assistants(crashed)[0]!.streaming).toBe(false);
    expect(users(crashed).map((u) => u.queued)).toEqual([false, false]);

    const next = run(
      [live(7, userMsg('q2')), live(8, { type: 'state', state: 'working' }), live(9, delta('msg_2', 'resposta nova'))],
      crashed,
    );
    expect(kinds(next)).toEqual(['user', 'assistant', 'user', 'notice', 'user', 'assistant']);
    expect(assistants(next).map((a) => [a.text, a.streaming])).toEqual([
      ['parcial velho', false],
      ['resposta nova', true],
    ]);
    expect(users(next).at(-1)).toMatchObject({ text: 'q2', queued: false });

    // Reinício do serviço: aviso + `sleeping`. Também vale com o resumo (mais novo) à frente do evento de estado.
    const restarted = run([
      { type: 'summary', summary: summary({ state: 'sleeping', lastSeq: 5 }) },
      live(1, userMsg('q1')),
      live(2, { type: 'state', state: 'working' }),
      live(3, delta('', 'meio')),
      live(4, { type: 'notice', level: 'warn', code: 'service_restarted', message: 'O serviço foi reiniciado.' }),
      live(5, { type: 'state', state: 'sleeping' }),
      live(6, userMsg('q2')),
      live(7, delta('', 'outra')),
    ]);
    expect(assistants(restarted).map((a) => [a.text, a.streaming])).toEqual([
      ['meio', false],
      ['outra', true],
    ]);
    expect(kinds(restarted)).toEqual(['user', 'assistant', 'notice', 'user', 'assistant']);
  });

  it('history and live events merge without duplicates', () => {
    // Reabrir no meio de um turno: os eventos ao vivo chegam antes da primeira página do histórico.
    const before = run([
      live(5, result('t1', 'feito')),
      live(6, delta('msg_2', 'Pronto')),
      live(6, delta('msg_2', 'Pronto')), // repetido: ignorado
    ]);
    const merged = run(
      [
        history([
          env(1, userMsg('liste os arquivos')),
          env(2, { type: 'state', state: 'working' }),
          env(3, answer('msg_1', [toolUse('t1')])),
          env(4, { type: 'context', usedTokens: 1200 }),
          env(5, result('t1', 'feito')),
        ]),
        live(5, result('t1', 'feito')), // de novo, depois da página: ignorado
        live(7, delta('msg_2', ', terminei.')),
      ],
      before,
    );
    expect(kinds(merged)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    // O resultado chegou ao vivo antes do pedido da ferramenta (na página): mesmo assim fica ligado.
    expect(tools(merged)[0]!.result).toEqual({ isError: false, content: 'feito' });
    expect(assistants(merged)[1]).toMatchObject({ messageId: 'msg_2', text: 'Pronto, terminei.', streaming: true });
    expect(merged.firstSeq).toBe(1);
    expect(merged.lastSeq).toBe(7);
    expect(merged.usedTokens).toBe(1200);
    expect(merged.hasMoreHistory).toBe(false);

    // A mesma página de novo (ex.: resposta repetida) não duplica nada.
    const again = run([history([env(1, userMsg('liste os arquivos')), env(3, answer('msg_1', [toolUse('t1')]))])], merged);
    expect(again.items).toEqual(merged.items);
  });

  it('older history pages are prepended in order', () => {
    const newest = run([
      history(
        [
          env(201, result('t9', 'saída')),
          env(202, { type: 'request_resolved', requestId: 'r1', outcome: 'denied' }),
          env(203, turnEnd()),
          env(204, userMsg('e agora?')),
        ],
        true,
      ),
    ]);
    expect(newest.hasMoreHistory).toBe(true);
    expect(newest.firstSeq).toBe(201);

    const older = run(
      [
        history(
          [
            env(198, userMsg('rode os testes')),
            env(199, answer('msg_1', [{ type: 'text', text: 'Rodando.' }, toolUse('t9')])),
            env(200, { type: 'request', request: pending('r1') }),
          ],
          false,
        ),
      ],
      newest,
    );
    expect(kinds(older)).toEqual(['user', 'assistant', 'tool', 'request', 'turn', 'user']);
    expect(older.items.map((i) => i.seq)).toEqual([198, 199, 199, 200, 203, 204]);
    // Na divisa das páginas: o resultado e o desfecho, que já tinham chegado, ficam ligados aos itens antigos.
    expect(tools(older)[0]!.result).toEqual({ isError: false, content: 'saída' });
    expect(requests(older)[0]!.outcome).toBe('denied');
    expect(older.firstSeq).toBe(198);
    expect(older.lastSeq).toBe(204);
    expect(older.hasMoreHistory).toBe(false);
  });

  it('settings, context and state update the header fields', () => {
    const s = run([
      live(1, { type: 'settings', model: 'claude-haiku-4-5', permissionMode: 'acceptEdits' }),
      live(2, { type: 'context', usedTokens: 45000 }),
      live(3, { type: 'state', state: 'working' }),
      live(4, { type: 'session', sessionId: 's1' }),
    ]);
    expect(s).toMatchObject({ model: 'claude-haiku-4-5', mode: 'acceptEdits', usedTokens: 45000, state: 'working' });
    expect(s.items).toEqual([]);
    expect(s.lastSeq).toBe(4);
  });

  it('the effort comes from settings and the summary; an old service (no field) reads as the default', () => {
    const fromEvent = run([live(1, { type: 'settings', model: 'opus', permissionMode: 'default', effort: 'xhigh' })]);
    expect(fromEvent.effort).toBe('xhigh');
    const back = run([live(2, { type: 'settings', model: 'opus', permissionMode: 'default', effort: null })], fromEvent);
    expect(back.effort).toBeNull();
    const old = run([live(1, { type: 'settings', model: 'opus', permissionMode: 'default' })]);
    expect(old.effort).toBeNull();

    expect(run([{ type: 'summary', summary: summary({ effort: 'low', lastSeq: 3 }) }]).effort).toBe('low');
    expect(run([{ type: 'summary', summary: summary({ lastSeq: 3 }) }]).effort).toBeNull();
  });

  it('summary fills the header and pending requests before any event', () => {
    const s = run([
      { type: 'summary', summary: summary({ state: 'waiting', model: 'claude-opus-5-5', permissionMode: 'plan', pending: [pending('r1')], lastSeq: 10 }) },
    ]);
    expect(s).toMatchObject({ state: 'waiting', model: 'claude-opus-5-5', mode: 'plan' });
    expect(requests(s)).toEqual([{ kind: 'request', seq: 10, request: pending('r1'), outcome: null }]);

    // A página traz o mesmo pedido: um cartão só, e o cabeçalho continua o do resumo (mais novo que a página).
    const loaded = run(
      [
        history([
          env(8, { type: 'settings', model: 'claude-sonnet-5', permissionMode: 'default' }),
          env(9, { type: 'request', request: pending('r1') }),
        ]),
      ],
      s,
    );
    expect(requests(loaded)).toHaveLength(1);
    expect(loaded).toMatchObject({ state: 'waiting', model: 'claude-opus-5-5', mode: 'plan' });

    // Eventos depois do resumo valem mais que ele.
    const after = run([live(11, { type: 'request_resolved', requestId: 'r1', outcome: 'allowed' }), live(12, { type: 'state', state: 'working' })], loaded);
    expect(after.state).toBe('working');
    expect(requests(after)[0]!.outcome).toBe('allowed');
  });
});
