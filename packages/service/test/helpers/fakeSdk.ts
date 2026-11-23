import type {
  AccountInfo, CanUseTool, ModelInfo, Options, PermissionMode, Query, SDKControlInitializeResponse, SDKMessage,
  SDKSessionInfo, SDKUserMessage, SessionMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type { AskOptions } from '../../src/requests.js';
import type { SdkAdapter } from '../../src/sdk.js';
import { sdkAssistant, sdkInit, sdkResult, sdkStateChanged, sdkTextDelta } from './sdkFixtures.js';

// SDK falso para os testes: nunca sobe o CLI nem usa a rede.
// Cada query lê a fila de entrada como o CLI: um turno por mensagem do usuário, um de cada vez.
// Na primeira mensagem de cada query emite sempre `sdkInit` (sessão nova, ou a de `options.resume`
// quando não há `forkSession`). Depois roda o roteiro do turno: o de `onTurn`, se houver; senão o padrão
// (`running`, dois deltas, `assistant` e `result` de sucesso). Terminado o roteiro, se não houver outra
// mensagem já na fila, emite `sdkStateChanged('idle')`, como o SDK depois do `result`. Assim um roteiro
// que não emite `result` e devolve com outra mensagem na fila simula o CLI juntando as duas num turno só.

export interface FakeTurn {
  text: string;
  query: FakeQuery;
  emit(msg: SDKMessage): void;
  /** Chama o `canUseTool` das opções da query, como o CLI faz antes de usar uma ferramenta. */
  ask(toolName: string, input: Record<string, unknown>, extra?: Partial<AskOptions>): Promise<unknown>;
  /** Resolve quando a query for interrompida durante este turno (na hora, se já foi). */
  waitForInterrupt(): Promise<void>;
}

export interface FakeQuery extends Query {
  options: Options;
  calls: {
    interrupt: number; setModel: string[]; setPermissionMode: string[]; close: number;
    applyFlagSettings: Array<Record<string, unknown>>;
  };
  /** A entrada (prompt) acabou; como o CLI, a query só lê a entrada seguinte depois do turno em andamento. */
  inputEnded: boolean;
  /** Faz o iterador de mensagens lançar `error`, como numa queda do processo. */
  crash(error: Error): void;
  /** Emite uma mensagem fora de um turno (ex.: a sessão acordada por uma tarefa em segundo plano). */
  emit(msg: SDKMessage): void;
}

export type TurnHandler = (turn: FakeTurn) => Promise<void>;

export interface FakeSdk {
  sdk: SdkAdapter;
  queries: FakeQuery[];                    // uma por chamada a query()
  onTurn(handler: TurnHandler): void;      // roteiro de cada mensagem do usuário (no lugar do padrão)
  sessions: SDKSessionInfo[];              // devolvidas por listSessions
  history: Map<string, SessionMessage[]>;  // devolvidas por getSessionMessages
  models: ModelInfo[];                     // devolvidos por supportedModels/initializationResult
  account: AccountInfo;                    // devolvida por accountInfo/initializationResult
}

interface Shared {
  fake: FakeSdk;
  handler(): TurnHandler | null;
  newSessionId(): string;   // fake-session-1, fake-session-2, …
  nextId(): number;         // ids de pedidos e mensagens
}

interface TurnState { interrupted: boolean; wake: Array<() => void> }
interface Reader { resolve(result: IteratorResult<SDKMessage, void>): void; reject(error: unknown): void }

const page = <T>(items: T[], offset = 0, limit?: number): T[] =>
  items.slice(offset, limit === undefined ? undefined : offset + limit);

/** Se a promessa já está resolvida, sem consumir o valor (a corrida usa a própria promessa, não uma derivada). */
async function isSettled(promise: Promise<unknown>): Promise<boolean> {
  const pending = {};
  try {
    return (await Promise.race([promise, pending])) !== pending;
  } catch {
    return true;
  }
}

export function createFakeSdk(): FakeSdk {
  let handler: TurnHandler | null = null;
  let sessions = 0;
  let lastId = 0;
  const fake: FakeSdk = {
    sdk: {
      query: ({ prompt, options }) => {
        const query = new FakeQueryImpl(options, prompt, shared) as unknown as FakeQuery;
        fake.queries.push(query);
        return query;
      },
      listSessions: async (options) => page(fake.sessions, options.offset, options.limit),
      getSessionMessages: async (sessionId, options) =>
        page(fake.history.get(sessionId) ?? [], options.offset, options.limit),
    },
    queries: [],
    onTurn: (h) => {
      handler = h;
    },
    sessions: [],
    history: new Map(),
    models: [
      {
        value: 'default', displayName: 'Default (recommended)', description: 'Modelo recomendado', supportsAutoMode: true,
        supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      },
      {
        value: 'opus', displayName: 'Opus 5.5', description: 'Opus 5.5', supportsAutoMode: true,
        supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      },
      { value: 'fable', displayName: 'Fable 5.2', description: 'Fable 5.2', supportsAutoMode: true },
      {
        value: 'sonnet', displayName: 'Sonnet 5.5', description: 'Sonnet 5.5', supportsAutoMode: true,
        supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'],
      },
      { value: 'haiku', displayName: 'Haiku 5.5', description: 'Haiku 5.5', supportsAutoMode: true },
      { value: 'claude-haiku-4-5', displayName: 'Haiku 4.5', description: 'Haiku 4.5', supportsAutoMode: false },
    ],
    account: {
      email: 'pessoa@example.com', organization: 'Organização de teste', subscriptionType: 'Claude Ultra',
      apiProvider: 'firstParty',
    },
  };
  const shared: Shared = {
    fake,
    handler: () => handler,
    newSessionId: () => `fake-session-${++sessions}`,
    nextId: () => ++lastId,
  };
  return fake;
}

function textOf(msg: SDKUserMessage): string {
  const content = msg.message.content;
  if (typeof content === 'string') return content;
  return content.map((block) => (block.type === 'text' ? block.text : '')).join('');
}

class FakeQueryImpl {
  readonly calls = {
    interrupt: 0, setModel: [] as string[], setPermissionMode: [] as string[], close: 0,
    applyFlagSettings: [] as Array<Record<string, unknown>>,
  };
  inputEnded = false;
  private readonly buffered: SDKMessage[] = [];
  private readonly readers: Reader[] = [];
  private ended = false;
  private failure: Error | null = null;
  private readonly abort = new AbortController();
  private turn: TurnState | null = null;
  private model: string;

  constructor(readonly options: Options, prompt: AsyncIterable<SDKUserMessage>, private readonly shared: Shared) {
    this.model = options.model ?? 'default';
    void this.drive(prompt);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  next(): Promise<IteratorResult<SDKMessage, void>> {
    const msg = this.buffered.shift();
    if (msg) return Promise.resolve({ value: msg, done: false });
    if (this.failure) {
      const error = this.failure;
      this.failure = null;
      return Promise.reject(error);
    }
    if (this.ended) return Promise.resolve({ value: undefined, done: true });
    return new Promise((resolve, reject) => this.readers.push({ resolve, reject }));
  }

  async return(): Promise<IteratorResult<SDKMessage, void>> {
    this.finish();
    return { value: undefined, done: true };
  }

  async interrupt(): Promise<{ still_queued: string[] }> {
    this.calls.interrupt += 1;
    const turn = this.turn;
    if (turn && !turn.interrupted) {
      turn.interrupted = true;
      for (const wake of turn.wake.splice(0)) wake();
    }
    this.emit(sdkResult('error_during_execution'));
    return { still_queued: [] };
  }

  async setModel(model?: string): Promise<void> {
    this.calls.setModel.push(model ?? '');
    this.model = model ?? 'default';
  }

  async setPermissionMode(mode: PermissionMode): Promise<void> {
    this.calls.setPermissionMode.push(mode);
  }

  async applyFlagSettings(settings: Record<string, unknown>): Promise<void> {
    this.calls.applyFlagSettings.push({ ...settings });
  }

  close(): void {
    this.calls.close += 1;
    this.buffered.length = 0;
    this.finish();
  }

  crash(error: Error): void {
    if (this.ended) return;
    this.ended = true;
    this.abort.abort();
    const reader = this.readers.shift();
    if (reader) reader.reject(error);
    else this.failure = error;
    for (const other of this.readers.splice(0)) other.resolve({ value: undefined, done: true });
  }

  async initializationResult(): Promise<SDKControlInitializeResponse> {
    return {
      commands: [], agents: [], output_style: 'default', available_output_styles: ['default'],
      models: this.shared.fake.models, account: this.shared.fake.account,
    };
  }

  async supportedModels(): Promise<ModelInfo[]> {
    return this.shared.fake.models;
  }

  async accountInfo(): Promise<AccountInfo> {
    return this.shared.fake.account;
  }

  emit(msg: SDKMessage): void {
    if (this.ended) return;
    const reader = this.readers.shift();
    if (reader) reader.resolve({ value: msg, done: false });
    else this.buffered.push(msg);
  }

  /** Fim do fluxo de mensagens; o que estiver no buffer ainda é entregue (o `close` o esvazia antes). */
  private finish(): void {
    if (this.ended) return;
    this.ended = true;
    this.abort.abort();
    for (const reader of this.readers.splice(0)) reader.resolve({ value: undefined, done: true });
  }

  /** Um turno por mensagem da entrada; quando a entrada acaba, o fluxo de mensagens também acaba. */
  private async drive(prompt: AsyncIterable<SDKUserMessage>): Promise<void> {
    const input = prompt[Symbol.asyncIterator]();
    let first = true;
    try {
      let next = input.next();
      for (;;) {
        const item = await next;
        if (item.done) this.inputEnded = true;
        if (item.done || this.ended) break;
        if (first) {
          first = false;
          this.emit(sdkInit(this.sessionIdForInit()));
        }
        await this.runTurn(textOf(item.value));
        next = input.next();
        // Sem outra mensagem já na fila, a sessão para (com mensagem na fila o CLI segue direto para ela).
        if (!(await isSettled(next))) this.emit(sdkStateChanged('idle'));
      }
    } catch (error) {
      this.crash(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    this.finish();
  }

  private sessionIdForInit(): string {
    const { resume, forkSession } = this.options;
    return resume && !forkSession ? resume : this.shared.newSessionId();
  }

  private async runTurn(text: string): Promise<void> {
    const state: TurnState = { interrupted: false, wake: [] };
    this.turn = state;
    const turn: FakeTurn = {
      text,
      query: this as unknown as FakeQuery,
      emit: (msg) => this.emit(msg),
      ask: (toolName, input, extra) => this.ask(toolName, input, extra),
      waitForInterrupt: () =>
        state.interrupted ? Promise.resolve() : new Promise<void>((resolve) => state.wake.push(resolve)),
    };
    try {
      const handler = this.shared.handler();
      await (handler ? handler(turn) : this.defaultTurn(turn));
    } finally {
      this.turn = null;
    }
  }

  private async defaultTurn(turn: FakeTurn): Promise<void> {
    const messageId = `fake-msg-${this.shared.nextId()}`;
    turn.emit(sdkStateChanged('running'));
    turn.emit(sdkTextDelta(messageId, 'Olá'));
    turn.emit(sdkTextDelta(messageId, ', tudo certo.'));
    turn.emit(sdkAssistant(messageId, this.model, [{ type: 'text', text: 'Olá, tudo certo.' }]));
    turn.emit(sdkResult('success', 'Olá, tudo certo.'));
  }

  private ask(toolName: string, input: Record<string, unknown>, extra: Partial<AskOptions> = {}): Promise<unknown> {
    const canUseTool = this.options.canUseTool;
    if (!canUseTool) return Promise.reject(new Error('FakeSdk: a query não recebeu canUseTool'));
    const n = this.shared.nextId();
    return canUseTool(toolName, input, {
      signal: this.abort.signal, toolUseID: `fake-tool-${n}`, requestId: `fake-request-${n}`, ...extra,
    } as Parameters<CanUseTool>[2]);
  }
}
