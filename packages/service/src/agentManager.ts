import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { AgentEvent, AgentSummary, EffortLevel, EventEnvelope, PermissionModeId } from '@escritorio-ia/protocol';
import { Agent, type AgentRecord } from './agent.js';
import { AgentStore } from './agentStore.js';
import { ServiceError } from './errors.js';
import { EventLog } from './eventLog.js';
import type { SdkAdapter } from './sdk.js';
import { importHistory } from './sessions.js';

export interface ManagerListener { onEvent(envelope: EventEnvelope): void; onAgent(summary: AgentSummary): void }

export interface ManagerDeps {
  dataDir: string; sdk: SdkAdapter; idleTimeoutMs: number; historyImportLimit: number; isRoot: boolean;
}

export interface CreateInput {
  name: string; cwd: string; model: string; permissionMode: PermissionModeId;
  effort?: EffortLevel | null;
  resume?: { sessionId: string; fork: boolean };
}

const RESTART_NOTICE: AgentEvent = {
  type: 'notice', level: 'warn', code: 'service_restarted',
  message: 'O serviço foi reiniciado; o trabalho em andamento foi interrompido.',
};

/** Um log que avisa o gerente de cada evento gravado (do agente, dos pedidos ou da importação). */
class NotifyingLog extends EventLog {
  constructor(agentId: string, dir: string, private readonly notify: (envelope: EventEnvelope) => void) {
    super(agentId, dir);
  }

  override append(event: AgentEvent, at?: number): EventEnvelope {
    const envelope = super.append(event, at);
    this.notify(envelope);
    return envelope;
  }
}

export class AgentManager {
  private readonly store: AgentStore;
  private readonly agents = new Map<string, { agent: Agent; log: EventLog }>(); // inclui os fechados
  private readonly listeners = new Set<ManagerListener>();

  constructor(private readonly deps: ManagerDeps) {
    this.store = new AgentStore(path.join(deps.dataDir, 'agents.json'));
  }

  restore(): void {
    for (const record of this.store.load()) {
      const log = this.makeLog(record.agentId);
      log.load();
      // Pedidos sem resposta morreram com o processo anterior: o log os fecha, como o cancelAll faria.
      for (const requestId of this.openRequests(log)) log.append({ type: 'request_resolved', requestId, outcome: 'cancelled' });
      const last = this.lastState(log);
      if (!record.closed && (last === 'working' || last === 'waiting')) {
        log.append(RESTART_NOTICE);
        log.append({ type: 'state', state: 'sleeping' });
      }
      this.register(record, log, true);
    }
  }

  async create(input: CreateInput): Promise<AgentSummary> {
    if (!path.isAbsolute(input.cwd)) throw new ServiceError('bad_request', 'O diretório de trabalho precisa ser um caminho absoluto.');
    if (input.permissionMode === 'bypassPermissions') {
      throw new ServiceError('bad_request', 'O modo bypassPermissions não é aceito nesta fase.');
    }
    const now = new Date().toISOString();
    const record: AgentRecord = {
      agentId: randomUUID(), name: input.name, cwd: input.cwd, sessionId: null, model: input.model,
      permissionMode: input.permissionMode, createdAt: now, lastActivityAt: now,
      resumeFrom: input.resume ? { ...input.resume } : null, closed: false, effort: input.effort ?? null,
    };
    const log = this.makeLog(record.agentId);
    log.load();
    if (input.resume) {
      const events = await importHistory(this.deps.sdk, input.resume.sessionId, input.cwd, this.deps.historyImportLimit);
      for (const event of events) log.append(event);
    }
    const agent = this.register(record, log, false);
    this.persist();
    this.emitAgent(agent);
    return agent.summary;
  }

  list(): AgentSummary[] {
    return [...this.agents.values()].filter((x) => !x.agent.record.closed).map((x) => x.agent.summary);
  }

  get(agentId: string): Agent {
    const entry = this.agents.get(agentId);
    if (!entry || entry.agent.record.closed) throw new ServiceError('not_found', 'Agente não encontrado.');
    return entry.agent;
  }

  history(agentId: string, beforeSeq: number | null, limit: number): { events: EventEnvelope[]; hasMore: boolean } {
    return this.entry(agentId).log.history(beforeSeq, limit);
  }

  since(agentId: string, seq: number): EventEnvelope[] {
    return this.entry(agentId).log.since(seq);
  }

  async close(agentId: string): Promise<void> {
    const agent = this.get(agentId);
    await agent.close();
    this.persist();
    this.emitAgent(agent);
  }

  subscribe(listener: ManagerListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  activeTurns(): number {
    return [...this.agents.values()].filter((x) => x.agent.activeTurn).length;
  }

  async shutdown(): Promise<void> {
    for (const { agent, log } of this.agents.values()) {
      try {
        // Trabalho interrompido pelo encerramento: o aviso fica no log (o restore vê `sleeping` e não o repete).
        if (agent.activeTurn || agent.summary.pending.length > 0) log.append(RESTART_NOTICE);
      } finally {
        agent.sleep(); // o processo fecha mesmo se o aviso não puder ser gravado
      }
    }
    this.persist();
  }

  private entry(agentId: string): { agent: Agent; log: EventLog } {
    this.get(agentId);
    return this.agents.get(agentId)!;
  }

  private makeLog(agentId: string): EventLog {
    return new NotifyingLog(agentId, path.join(this.deps.dataDir, 'agents', agentId), (envelope) => {
      for (const l of [...this.listeners]) {
        // Um ouvinte com defeito (ex.: socket fechado) não pode quebrar o agente nem os outros ouvintes.
        try { l.onEvent(envelope); } catch { /* isolado de propósito */ }
      }
    });
  }

  private register(record: AgentRecord, log: EventLog, startAsleep: boolean): Agent {
    const agent = new Agent({
      record, log, sdk: this.deps.sdk, idleTimeoutMs: this.deps.idleTimeoutMs, isRoot: this.deps.isRoot,
      startAsleep, onChange: (a) => {
        this.persist();
        this.emitAgent(a);
      },
    });
    this.agents.set(record.agentId, { agent, log });
    return agent;
  }

  /** Os pedidos do log ainda sem `request_resolved`, na ordem em que foram feitos. */
  private openRequests(log: EventLog): string[] {
    const open = new Set<string>();
    for (const { event } of log.since(0)) {
      if (event.type === 'request') open.add(event.request.requestId);
      else if (event.type === 'request_resolved') open.delete(event.requestId);
    }
    return [...open];
  }

  private lastState(log: EventLog): string | null {
    const states = log.since(0).filter((e) => e.event.type === 'state');
    const last = states[states.length - 1]?.event;
    return last && last.type === 'state' ? last.state : null;
  }

  private persist(): void {
    this.store.save([...this.agents.values()].map((x) => x.agent.record));
  }

  private emitAgent(agent: Agent): void {
    const summary = agent.summary;
    for (const l of [...this.listeners]) {
      try { l.onAgent(summary); } catch { /* isolado de propósito: ver makeLog */ }
    }
  }
}
