import type { PermissionResult, Query, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentEvent, AgentState, AgentSummary, Decision, PermissionModeId } from '@escritorio-ia/protocol';
import { ServiceError } from './errors.js';
import type { EventLog } from './eventLog.js';
import { createInputQueue, type InputQueue } from './inputQueue.js';
import { normalizeSdkMessage } from './normalize.js';
import { RequestBroker } from './requests.js';
import { SDK_PRESET, type SdkAdapter } from './sdk.js';

export interface AgentRecord {
  agentId: string; name: string; cwd: string; sessionId: string | null; model: string;
  permissionMode: PermissionModeId; createdAt: string; lastActivityAt: string;
  resumeFrom: { sessionId: string; fork: boolean } | null; closed: boolean;
}

export interface AgentDeps {
  record: AgentRecord; log: EventLog; sdk: SdkAdapter; idleTimeoutMs: number;
  onChange: (agent: Agent) => void; isRoot: boolean;
}

/** Um processo do SDK em modo streaming: a fila de entrada e a query que a consome. */
interface Run { query: Query; input: InputQueue; done: Promise<void> }

/** Estado do agente quando não há turno nem pedido em andamento. */
type RestState = 'idle' | 'sleeping' | 'error' | 'closed';

const INTERRUPTED = 'Interrompido pelo usuário.';
const PROCESS_ENDED = 'O processo do agente terminou inesperadamente.';

/**
 * Uma sessão longa do SDK por agente. O processo só sobe no primeiro `send`, dorme após `idleTimeoutMs`
 * sem atividade e é retomado (`resume`) no envio seguinte.
 */
export class Agent {
  readonly record: AgentRecord;
  private readonly log: EventLog;
  private readonly sdk: SdkAdapter;
  private readonly idleTimeoutMs: number;
  private readonly onChange: (agent: Agent) => void;
  private readonly isRoot: boolean;
  private readonly broker: RequestBroker;
  private run: Run | null = null;
  private turns = 0; // mensagens enviadas cujo turno ainda não terminou
  private rest: RestState;
  private state: AgentState;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: AgentDeps) {
    this.record = deps.record;
    this.log = deps.log;
    this.sdk = deps.sdk;
    this.idleTimeoutMs = deps.idleTimeoutMs;
    this.onChange = deps.onChange;
    this.isRoot = deps.isRoot;
    this.rest = deps.record.closed ? 'closed' : 'idle';
    this.state = this.rest;
    this.broker = new RequestBroker((event) => {
      this.log.append(event);
      this.syncState(true); // a lista de pendentes mudou
    });
  }

  get summary(): AgentSummary {
    const r = this.record;
    return {
      agentId: r.agentId, name: r.name, cwd: r.cwd, sessionId: r.sessionId, model: r.model,
      permissionMode: r.permissionMode, state: this.state, pending: this.broker.pending(),
      createdAt: r.createdAt, lastActivityAt: r.lastActivityAt, lastSeq: this.log.lastSeq,
    };
  }

  get activeTurn(): boolean {
    return this.turns > 0;
  }

  send(text: string): void {
    if (this.record.closed) throw new ServiceError('invalid_state', 'O agente foi fechado.');
    const run = this.run ?? this.start();
    this.touch();
    this.log.append({ type: 'user_message', text, source: 'app' });
    this.turns += 1;
    this.rest = 'idle';
    run.input.push(text); // com um turno em andamento, fica na fila do SDK
    this.syncState();
  }

  async interrupt(): Promise<void> {
    const run = this.run;
    if (!run || !this.activeTurn) return;
    this.broker.cancelAll();
    this.log.append({ type: 'notice', level: 'info', code: 'interrupted', message: INTERRUPTED });
    await run.query.interrupt();
  }

  async setModel(model: string): Promise<void> {
    this.record.model = model;
    await this.applySettings(this.run?.query.setModel(model));
  }

  async setMode(mode: PermissionModeId): Promise<void> {
    if (mode === 'bypassPermissions' && this.isRoot) {
      throw new ServiceError('bad_request', 'O modo bypassPermissions não é permitido com o serviço rodando como root.');
    }
    this.record.permissionMode = mode;
    await this.applySettings(this.run?.query.setPermissionMode(mode));
  }

  respond(requestId: string, decision: Decision): { ok: true } | { ok: false; error: string } {
    const result = this.broker.respond(requestId, decision);
    if (!result.ok) return result;
    if (result.followUpMode) {
      // O modo fica gravado mesmo se a query viva falhar (a queda aparece no pump); o próximo processo já sobe com ele.
      this.setMode(result.followUpMode).catch(() => undefined);
    }
    return { ok: true };
  }

  sleep(): void {
    if (!this.record.closed) this.stop('sleeping');
  }

  async close(): Promise<void> {
    if (this.record.closed) return;
    this.record.closed = true;
    const run = this.stop('closed');
    await run?.done;
  }

  private start(): Run {
    const r = this.record;
    const resume = r.sessionId ?? r.resumeFrom?.sessionId;
    const input = createInputQueue();
    const query = this.sdk.query({
      prompt: input.iterable,
      options: {
        ...SDK_PRESET,
        includePartialMessages: true,
        env: { ...process.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' },
        cwd: r.cwd,
        model: r.model,
        permissionMode: r.permissionMode, // a retomada não restaura o modo salvo
        canUseTool: (toolName, toolInput, options) =>
          this.broker.ask(toolName, toolInput, options) as Promise<PermissionResult>,
        ...(resume ? { resume, forkSession: r.resumeFrom?.fork ?? false } : {}),
      },
    });
    const run: Run = { query, input, done: Promise.resolve() };
    this.run = run;
    run.done = this.pump(run).catch((error: unknown) => {
      console.error(`[agente ${r.agentId}] falha ao tratar o fim do processo:`, error);
    });
    return run;
  }

  /** Lê as mensagens até a query acabar; uma query já descartada (sono, fechamento, falha) é ignorada. */
  private async pump(run: Run): Promise<void> {
    let failure: unknown = new Error(PROCESS_ENDED);
    try {
      for await (const msg of run.query) {
        if (this.run !== run) return;
        this.handle(msg);
      }
    } catch (error) {
      failure = error;
    }
    if (this.run === run) {
      const message = failure instanceof Error ? failure.message : String(failure);
      this.stop('error', { type: 'notice', level: 'error', code: 'process_error', message });
    }
  }

  private handle(msg: SDKMessage): void {
    this.touch();
    for (const event of normalizeSdkMessage(msg)) {
      // O estado vem dos envios, pedidos e fins de turno; o `running` do SDK repetiria o `working` do envio.
      if (event.type === 'state') continue;
      this.log.append(event);
      if (event.type === 'session') {
        this.record.sessionId = event.sessionId;
        this.record.resumeFrom = null;
        this.onChange(this);
      } else if (event.type === 'turn_end') {
        this.turns = Math.max(0, this.turns - 1);
        if (this.turns === 0) {
          this.rest = event.isError && event.subtype !== 'error_during_execution' ? 'error' : 'idle';
        }
        this.syncState();
      }
    }
  }

  /** Grava a configuração mesmo se a query viva recusar a troca: o próximo processo já sobe com ela. */
  private async applySettings(live: Promise<void> | undefined): Promise<void> {
    try {
      await live;
    } finally {
      this.log.append({ type: 'settings', model: this.record.model, permissionMode: this.record.permissionMode });
      this.onChange(this);
    }
  }

  /**
   * Encerra o processo atual (se houver) e deixa o agente em `rest`; pedidos pendentes viram `cancelled`.
   * Turnos e repouso mudam antes do cancelamento, para não registrar um `working` passageiro.
   */
  private stop(rest: RestState, notice?: AgentEvent): Run | null {
    const run = this.run;
    this.run = null;
    this.clearIdleTimer();
    this.turns = 0;
    this.rest = rest;
    if (notice) this.log.append(notice);
    this.broker.cancelAll();
    if (run) {
      run.input.end();
      run.query.close();
    }
    this.syncState(true);
    return run;
  }

  /** Estado derivado: fechado > esperando > trabalhando > repouso. Só as mudanças vão para o log. */
  private syncState(notify = false): void {
    let next: AgentState = this.rest;
    if (this.rest !== 'closed') {
      if (this.broker.pending().length > 0) next = 'waiting';
      else if (this.turns > 0) next = 'working';
    }
    const changed = next !== this.state;
    if (changed) {
      this.state = next;
      this.log.append({ type: 'state', state: next });
    }
    if (changed || notify) this.onChange(this);
  }

  /** Atividade: atualiza `lastActivityAt` e reinicia a contagem do sono. */
  private touch(): void {
    this.record.lastActivityAt = new Date().toISOString();
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.run && !this.activeTurn && this.broker.pending().length === 0) this.sleep();
    }, this.idleTimeoutMs);
    this.idleTimer.unref();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}
