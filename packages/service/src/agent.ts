import type { PermissionResult, Query, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import {
  AGENT_NAME_MAX, type AgentEvent, type AgentState, type AgentSummary, type Decision, type EffortLevel,
  type PermissionModeId,
} from '@escritorio-ia/protocol';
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
  /** O esforço escolhido; null ou ausente (registros de antes do esforço): o padrão do modelo. */
  effort?: EffortLevel | null;
}

export interface AgentDeps {
  record: AgentRecord; log: EventLog; sdk: SdkAdapter; idleTimeoutMs: number;
  onChange: (agent: Agent) => void;
  /** Sem efeito na Fase 1: bypassPermissions é recusado em qualquer host. */
  isRoot: boolean;
  /** Começa em `sleeping` (agente restaurado), sem gravar evento de estado. */
  startAsleep?: boolean;
}

/** Um processo do SDK em modo streaming: a fila de entrada e a query que a consome. */
interface Run { query: Query; input: InputQueue; done: Promise<void> }

/** Estado do agente quando não há turno nem pedido em andamento. */
type RestState = 'idle' | 'sleeping' | 'error' | 'closed';

const INTERRUPTED = 'Interrompido pelo usuário.';
const PROCESS_ENDED = 'O processo do agente terminou inesperadamente.';

/** O estado da sessão vindo do SDK (`system/session_state_changed`), que o normalizador não repassa. */
function sdkSessionState(msg: SDKMessage): string | null {
  return msg.type === 'system' && msg.subtype === 'session_state_changed' ? msg.state : null;
}

/**
 * Uma sessão longa do SDK por agente. O processo só sobe no primeiro `send`, dorme após `idleTimeoutMs`
 * parado e é retomado (`resume`) no envio seguinte. A atividade começa num envio (ou num `running` do SDK
 * com o agente parado) e só termina no `idle` do SDK: o CLI pode juntar mensagens da fila num turno só,
 * então o número de `result` não diz quando ele parou.
 */
export class Agent {
  readonly record: AgentRecord;
  private readonly log: EventLog;
  private readonly sdk: SdkAdapter;
  private readonly idleTimeoutMs: number;
  private readonly onChange: (agent: Agent) => void;
  private readonly broker: RequestBroker;
  private run: Run | null = null;
  private busy = false; // atividade em andamento
  private lastTurnFailed = false; // o último `turn_end` desta atividade foi um erro (fora interrupção)
  private rest: RestState;
  private state: AgentState;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: AgentDeps) {
    this.record = deps.record;
    this.log = deps.log;
    this.sdk = deps.sdk;
    this.idleTimeoutMs = deps.idleTimeoutMs;
    this.onChange = deps.onChange;
    this.rest = deps.record.closed ? 'closed' : deps.startAsleep ? 'sleeping' : 'idle';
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
      permissionMode: r.permissionMode, effort: r.effort ?? null, state: this.state, pending: this.broker.pending(),
      createdAt: r.createdAt, lastActivityAt: r.lastActivityAt, lastSeq: this.log.lastSeq,
    };
  }

  get activeTurn(): boolean {
    return this.busy;
  }

  send(text: string): void {
    if (this.record.closed) throw new ServiceError('invalid_state', 'O agente foi fechado.');
    const run = this.run ?? this.start();
    this.record.lastActivityAt = new Date().toISOString();
    this.log.append({ type: 'user_message', text, source: 'app' });
    run.input.push(text); // com uma atividade em andamento, fica na fila do SDK
    this.beginActivity();
  }

  async interrupt(): Promise<void> {
    const run = this.run;
    if (!run || !this.busy) return;
    this.broker.cancelAll();
    this.log.append({ type: 'notice', level: 'info', code: 'interrupted', message: INTERRUPTED });
    await run.query.interrupt();
  }

  async setModel(model: string): Promise<void> {
    this.record.model = model;
    await this.applySettings(this.run?.query.setModel(model));
  }

  async setMode(mode: PermissionModeId): Promise<void> {
    // Fase 1: o serviço roda como root num servidor compartilhado; pular permissões não é aceito em host nenhum.
    if (mode === 'bypassPermissions') {
      throw new ServiceError('bad_request', 'O modo bypassPermissions não é aceito nesta fase.');
    }
    this.record.permissionMode = mode;
    await this.applySettings(this.run?.query.setPermissionMode(mode));
  }

  /**
   * O esforço (null: o padrão do modelo). Na query viva vai como a configuração `effortLevel` da sessão; o próximo
   * processo já sobe com ele. Um nível que o modelo não tem é rebaixado pelo próprio Claude Code.
   */
  async setEffort(effort: EffortLevel | null): Promise<void> {
    this.record.effort = effort;
    await this.applySettings(this.run?.query.applyFlagSettings({ effortLevel: effort }));
  }

  /** O nome da conversa (o que o escritório e o chat mostram). Só o registro muda: a sessão do SDK segue igual. */
  rename(name: string): void {
    if (this.record.closed) throw new ServiceError('invalid_state', 'O agente foi fechado.');
    const trimmed = name.trim();
    // eslint-disable-next-line no-control-regex
    if (trimmed === '' || trimmed.length > AGENT_NAME_MAX || /[\u0000-\u001f\u007f]/.test(trimmed)) {
      throw new ServiceError('bad_request', `O nome precisa ter de 1 a ${AGENT_NAME_MAX} caracteres, numa linha só.`);
    }
    this.record.name = trimmed;
    this.onChange(this);
  }

  respond(requestId: string, decision: Decision): { ok: true } | { ok: false; error: string } {
    const result = this.broker.respond(requestId, decision);
    if (!result.ok) return result;
    if (result.followUpMode) {
      // O CLI troca o modo pelo `setMode` que foi junto da aprovação; aqui só o registro (o próximo processo já
      // sobe com ele) e o aviso.
      this.record.permissionMode = result.followUpMode;
      this.recordSettings();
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
        ...(r.effort ? { effort: r.effort } : {}), // nem o esforço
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
    this.record.lastActivityAt = new Date().toISOString();
    for (const event of normalizeSdkMessage(msg)) {
      if (event.type === 'state') continue; // o estado do SDK é lido da mensagem crua, abaixo
      this.log.append(event);
      if (event.type === 'session') {
        this.record.sessionId = event.sessionId;
        this.record.resumeFrom = null;
        this.onChange(this);
      } else if (event.type === 'turn_end') {
        this.lastTurnFailed = event.isError && event.subtype !== 'error_during_execution';
      }
    }
    const sdkState = sdkSessionState(msg);
    // `running` com o agente parado: a sessão acordou sem envio (ex.: uma tarefa em segundo plano).
    if (sdkState === 'running' && !this.busy) this.beginActivity();
    else if (sdkState === 'idle' && this.busy && this.broker.pending().length === 0) this.endActivity();
    if (!this.busy) this.armIdleTimer(); // parado, cada mensagem recomeça a contagem do sono
  }

  /** Começa uma atividade (se ainda não houver): `working`, sem contagem de sono. */
  private beginActivity(): void {
    if (!this.busy) {
      this.busy = true;
      this.lastTurnFailed = false;
      this.clearIdleTimer();
    }
    this.syncState();
  }

  /** Fim da atividade (o SDK parou): `idle`, ou `error` se o último turno falhou sem ser interrompido. */
  private endActivity(): void {
    this.busy = false;
    this.rest = this.lastTurnFailed ? 'error' : 'idle';
    this.syncState();
  }

  /** Grava a configuração mesmo se a query viva recusar a troca: o próximo processo já sobe com ela. */
  private async applySettings(live: Promise<void> | undefined): Promise<void> {
    try {
      await live;
    } finally {
      this.recordSettings();
    }
  }

  /** O evento `settings` com a configuração do registro, que é gravado (onChange). */
  private recordSettings(): void {
    const r = this.record;
    this.log.append({ type: 'settings', model: r.model, permissionMode: r.permissionMode, effort: r.effort ?? null });
    this.onChange(this);
  }

  /**
   * Encerra o processo atual (se houver) e deixa o agente em `rest`; pedidos pendentes viram `cancelled`.
   * Atividade e repouso mudam antes do cancelamento, para não registrar um `working` passageiro. O processo
   * fecha antes de qualquer gravação: um log que falha (disco cheio, E/S) não pode deixar o CLI vivo e sem dono.
   */
  private stop(rest: RestState, notice?: AgentEvent): Run | null {
    const run = this.run;
    this.run = null;
    this.clearIdleTimer();
    this.busy = false;
    this.rest = rest;
    if (run) {
      run.input.end();
      run.query.close();
    }
    try {
      if (notice) this.log.append(notice);
      this.broker.cancelAll();
    } finally {
      this.syncState(true);
    }
    return run;
  }

  /** Estado derivado: fechado > esperando > trabalhando > repouso. Só as mudanças vão para o log. */
  private syncState(notify = false): void {
    let next: AgentState = this.rest;
    if (this.rest !== 'closed') {
      if (this.broker.pending().length > 0) next = 'waiting';
      else if (this.busy) next = 'working';
    }
    const changed = next !== this.state;
    if (changed) {
      this.state = next;
      this.log.append({ type: 'state', state: next });
    }
    if (changed || notify) this.onChange(this);
  }

  /** (Re)começa a contagem do sono; só é chamada com o agente parado. */
  private armIdleTimer(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.run && !this.busy && this.broker.pending().length === 0) this.sleep();
    }, this.idleTimeoutMs);
    this.idleTimer.unref();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}
