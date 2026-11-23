import * as fs from 'node:fs';

import type { ServiceClient } from '@escritorio-ia/connection';
import {
  describeTool, type AgentSummary, type EventEnvelope, type PendingRequest, type RequestKind,
} from '@escritorio-ia/protocol';
import type { StateAdapter } from '../../../vendor/pixel-agents/core/src/adapter.js';
import type { Directory } from '../../../vendor/pixel-agents/core/src/messages.js';
import { repeatFor, rosterPick } from '../../../vendor/pixel-agents/core/src/paletteUtils.js';
import { createAgentState } from '../../../vendor/pixel-agents/server/src/agentState.js';
import type { AgentStateStore } from '../../../vendor/pixel-agents/server/src/agentStateStore.js';
import { listDirectories } from '../../../vendor/pixel-agents/server/src/directories.js';
import { assignPaletteIfNeeded, getPaletteCount } from '../../../vendor/pixel-agents/server/src/paletteAssigner.js';
import { claudeProvider } from '../../../vendor/pixel-agents/server/src/providers/index.js';
import type { AgentState } from '../../../vendor/pixel-agents/server/src/types.js';
import type { AwayCandidate, HistoryPage } from './awaySummary.js';
import { lastSegment, roomIdFromPath, roomPath, writeJsonAtomic, type Room, type RoomStore } from './rooms.js';

/** Um agente remoto: o servidor (alias do `~/.ssh/config`) e o id do agente no serviço. */
export interface AgentKey { hostAlias: string; agentId: string }

export interface RemoteBridgeDeps {
  store: AgentStateStore;
  rooms: RoomStore;
  /**
   * `agents-ui.json`: personagem, assento e o último evento visto (`lastSeenSeq`, para o resumo de ausência) de cada
   * agente, pela chave `<host>/<agentId>`.
   */
  uiStateFile: string;
  /** O cliente conectado do servidor (para criar e fechar agentes), ou null se ele estiver offline. */
  clientFor(hostAlias: string): ServiceClient | null;
  /** Um agente lançado pelo escritório já tem personagem (o app abre o chat dele). */
  onAgentLaunched?(key: AgentKey, officeId: number): void;
}

/** Contexto máximo para a barra (Global Constraints): 1M; 200k só para ids com `haiku-4-5`. */
export function maxContextTokensFor(model: string): number {
  return model.includes('haiku-4-5') ? 200_000 : 1_000_000;
}

/**
 * O que volta igual depois de reiniciar o app: o personagem (palette + repeat), o assento e o último evento que o
 * usuário viu (gravado ao abrir o chat e ao fechar o app).
 */
interface Look { palette?: number; repeat?: number; seatId?: string; lastSeenSeq?: number }

/** O que a ponte sabe de cada agente além do `AgentState` do vendor. */
interface Tracked {
  key: AgentKey;
  keyStr: string;
  officeId: number;
  roomId: string;
  name: string;
  /** O modelo pedido (`AgentSummary.model`/`settings`; pode ser `default`). */
  configuredModel: string;
  /** O modelo que respondeu por último (`assistant_message.model`): decide o tamanho da janela. */
  liveModel: string;
  /** O escritório mostra "esperando resposta" (pergunta, plano ou erro), não "terminou". */
  awaiting: boolean;
  /** Pedidos em aberto (permissão, pergunta, plano). */
  requests: Map<string, RequestKind>;
  /** O último resumo do serviço (welcome, agent_updated ou a resposta do agent.create), para o chat. */
  summary: AgentSummary;
  /** O maior `seq` deste agente que o app recebeu (o welcome vale como referência; ver `upsert`). */
  lastSeq: number;
}

/** O servidor da sala não está conectado: a mensagem diz onde conectar. */
function disconnectedText(hostAlias: string): string {
  return `O servidor ${hostAlias} está desconectado. Abra "Salas" e clique em "Conectar".`;
}

interface HostLink { client: ServiceClient | null; unsubscribe: Array<() => void>; offline: boolean }

interface Launch {
  room: Room;
  palette: number | undefined;
  /** A conversa importada (`agent.create` com `resume`); null num agente novo. */
  sessionId: string | null;
  /** O agente criado por este lançamento, quando o resumo dele chega antes da resposta. */
  agent: Tracked | null;
  /** A resposta do `agent.create` não veio a tempo: o lançamento fica, e o resumo do agente abre o chat. */
  timedOut: boolean;
}

const keyOfStrings = (hostAlias: string, agentId: string) => `${hostAlias}/${agentId}`;
const MAX_IMPORT_NAME = 40;
const IMPORT_FALLBACK_NAME = 'Conversa importada';
/** O `agent.create` com `resume` lê a conversa inteira no servidor (há históricos de centenas de MB). */
export const IMPORT_TIMEOUT_MS = 180_000;
const STILL_IMPORTING = 'Ainda importando a conversa no servidor…';
const ALREADY_IMPORTING = 'Esta conversa já está sendo importada.';
const launchKey = (hostAlias: string, name: string) => `${hostAlias}\n${name}`;
const isTimeout = (error: unknown) => (error as { code?: unknown } | null)?.code === 'timeout';

/**
 * Serviço → escritório: transforma os agentes e eventos de cada servidor (via `ServiceClient`) em personagens do
 * `AgentStateStore` do vendor, com as mesmas mensagens que os hooks e as transcrições produzem lá (mapa de integração
 * §2), e lança/fecha agentes remotos pelo escritório (`RemoteLauncher`).
 *
 * Toda transição só transmite quando muda o que o escritório mostra: um welcome repetido (reconexão) não cria,
 * nem anima, nada duas vezes.
 */
export class RemoteBridge {
  private readonly store: AgentStateStore;
  private readonly rooms: RoomStore;
  private readonly uiStateFile: string;
  private readonly clientFor: (hostAlias: string) => ServiceClient | null;
  private readonly onAgentLaunched?: (key: AgentKey, officeId: number) => void;
  private readonly agents = new Map<string, Tracked>();
  private readonly byOffice = new Map<number, Tracked>();
  /** Id do escritório de cada agente já visto nesta execução: estável mesmo se ele sair e voltar. */
  private readonly officeIds = new Map<string, number>();
  private readonly hosts = new Map<string, HostLink>();
  /** Lançamentos com `agent.create` em andamento (o resumo do agente pode chegar antes da resposta). */
  private readonly launching = new Map<string, Launch>();
  /** `agent.close` já enviado (ou em andamento) por agente: o serviço recebe um só. */
  private readonly closing = new Map<string, Promise<void>>();
  /** O adaptador do escritório (sem a escuta de assentos), para corrigir a entrada de assento de um id novo. */
  private readonly officeAdapter: StateAdapter | undefined;
  private ui: Record<string, Look>;

  constructor(deps: RemoteBridgeDeps) {
    this.store = deps.store;
    this.rooms = deps.rooms;
    this.uiStateFile = deps.uiStateFile;
    this.clientFor = deps.clientFor;
    this.onAgentLaunched = deps.onAgentLaunched;
    this.ui = readUi(deps.uiStateFile);
    // A página salva os assentos (saveAgentSeats → adapter.saveSeats) pelo id do escritório, que só vale nesta
    // execução: a ponte escuta essas gravações para guardar o assento pela chave estável do agente.
    this.officeAdapter = deps.store.getAdapter();
    if (this.officeAdapter) {
      deps.store.setAdapter(withSeatTap(this.officeAdapter, (seats) => this.rememberSeats(seats)));
    }
  }

  /**
   * Assina o cliente novo de um servidor; chamado pelo `HostConnection.onClient`, antes do `connect()` dele
   * (Ruling P3-R2). As assinaturas do cliente anterior desse servidor são descartadas. Cada `welcome` reconcilia.
   */
  attachHost(hostAlias: string, client: ServiceClient): void {
    let link = this.hosts.get(hostAlias);
    if (!link) {
      link = { client: null, unsubscribe: [], offline: false };
      this.hosts.set(hostAlias, link);
    }
    for (const unsubscribe of link.unsubscribe.splice(0)) unsubscribe();
    link.client = client;
    const current = link;
    const live = () => current.client === client;
    link.unsubscribe.push(
      client.on('welcome', (agents) => {
        if (live()) this.guard('welcome', hostAlias, () => this.onWelcome(hostAlias, agents));
      }),
      client.on('event', (envelope) => {
        if (live()) this.guard('evento', hostAlias, () => this.onEvent(hostAlias, envelope));
      }),
      client.on('agent', (summary) => {
        if (live()) this.guard('agente', hostAlias, () => this.onSummary(hostAlias, summary));
      }),
    );
  }

  /**
   * O servidor saiu do ar: os personagens dele ficam, parados (sem ferramenta, esperando). Repetir o aviso (cada
   * estado da reconexão) não faz nada até o próximo welcome.
   */
  hostOffline(hostAlias: string): void {
    const link = this.hosts.get(hostAlias);
    if (!link || link.offline) return;
    link.offline = true;
    // A resposta ou o resumo de um lançamento que passou do prazo vinham por esta conexão: ele é esquecido (se o
    // agente foi criado, o próximo welcome o traz como qualquer outro), e importar a conversa volta a ser possível.
    for (const [key, launch] of [...this.launching]) {
      if (launch.timedOut && launch.room.hostAlias === hostAlias) this.launching.delete(key);
    }
    for (const t of this.agents.values()) {
      if (t.key.hostAlias !== hostAlias) continue;
      const agent = this.store.get(t.officeId);
      if (!agent) continue;
      clearForegroundTools(agent);
      agent.permissionSent = false;
      agent.hadToolsInTurn = false;
      t.requests.clear();
      this.store.broadcast({ type: 'agentToolsClear', id: t.officeId });
      agent.isWaiting = true;
      agent.turnActive = false;
      t.awaiting = false;
      this.store.broadcast({ type: 'agentStatus', id: t.officeId, status: 'waiting' });
    }
  }

  /** `RemoteLauncher.launch`: cria o agente no serviço, na pasta da sala, e o personagem com a paleta escolhida. */
  async launch(directoryPath: string, palette: number | undefined): Promise<void> {
    const roomId = roomIdFromPath(directoryPath);
    if (!roomId) throw new Error('Os agentes só podem ser criados numa sala do escritório.');
    const { room, client } = this.roomAndClient(roomId);
    await this.createAgent(room, client, `${room.name} #${this.nextNumber(room)}`, palette);
  }

  /**
   * Conversa antiga do servidor (`sessions.list`) num agente novo da sala: `agent.create` com `resume` (cópia ou
   * continuação), nome igual ao título (até 40 caracteres), personagem novo; depois o app abre o chat dele. A mesma
   * conversa ainda sendo importada na mesma sala é recusada (repetir duplicaria o agente e a leitura no servidor).
   */
  async importSession(roomId: string, input: { sessionId: string; fork: boolean; title: string }): Promise<void> {
    const { room, client } = this.roomAndClient(roomId);
    for (const launch of this.launching.values()) {
      if (launch.room.roomId === room.roomId && launch.sessionId === input.sessionId) throw new Error(ALREADY_IMPORTING);
    }
    const name = [...input.title.trim()].slice(0, MAX_IMPORT_NAME).join('').trim() || IMPORT_FALLBACK_NAME;
    await this.createAgent(room, client, name, undefined, { sessionId: input.sessionId, fork: input.fork });
  }

  /** Quantos agentes abertos a sala tem (a sala só pode ser removida com zero). */
  openAgentsIn(roomId: string): number {
    let n = 0;
    for (const t of this.agents.values()) if (t.roomId === roomId) n++;
    return n;
  }

  private roomAndClient(roomId: string): { room: Room; client: ServiceClient } {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error('Sala não encontrada.');
    const client = this.clientFor(room.hostAlias);
    if (!client) throw new Error(disconnectedText(room.hostAlias));
    return { room, client };
  }

  /**
   * Sem resposta a tempo, o serviço pode ainda estar criando o agente (ex.: lendo uma conversa grande): o lançamento
   * não é descartado, e o resumo do agente, quando chegar, abre o chat dele (`upsert`). A importação avisa que segue.
   */
  private async createAgent(
    room: Room, client: ServiceClient, name: string, palette: number | undefined,
    resume?: { sessionId: string; fork: boolean },
  ): Promise<void> {
    const launch: Launch = { room, palette, sessionId: resume?.sessionId ?? null, agent: null, timedOut: false };
    const pending = launchKey(room.hostAlias, name);
    this.launching.set(pending, launch);
    const settle = () => {
      if (this.launching.get(pending) === launch) this.launching.delete(pending);
    };
    let created: AgentSummary | null = null;
    let arrived: Tracked | null = null;
    try {
      created = await client.request<AgentSummary>(
        {
          type: 'agent.create', name, cwd: room.path, model: 'default', permissionMode: 'default',
          ...(resume ? { resume } : {}),
        },
        resume ? { timeoutMs: IMPORT_TIMEOUT_MS } : undefined,
      );
    } catch (error) {
      if (!isTimeout(error)) {
        settle();
        throw error;
      }
      if (!launch.agent) {
        launch.timedOut = true;
        throw resume ? new Error(STILL_IMPORTING) : error;
      }
      arrived = launch.agent; // o resumo do agente já tinha chegado: só a resposta se perdeu
    }
    settle();
    let t = arrived;
    if (!t) {
      if (!created || typeof created.agentId !== 'string') throw new Error('O serviço não devolveu o agente criado.');
      t = this.upsert(room.hostAlias, created, { launch, reconcile: false });
    }
    this.onAgentLaunched?.({ ...t.key }, t.officeId);
  }

  /** `RemoteLauncher.close`: pede `agent.close` uma vez; o personagem sai quando o serviço avisar que fechou. */
  close(officeAgentId: number): Promise<void> {
    const t = this.byOffice.get(officeAgentId);
    if (!t) return Promise.reject(new Error('Este agente não está mais no escritório.'));
    const inflight = this.closing.get(t.keyStr);
    if (inflight) return inflight;
    const client = this.clientFor(t.key.hostAlias);
    if (!client) return Promise.reject(new Error(disconnectedText(t.key.hostAlias)));
    const closing: Promise<void> = client.request({ type: 'agent.close', agentId: t.key.agentId }).then(
      () => undefined,
      (error: unknown) => {
        // Uma falha libera um novo pedido.
        if (this.closing.get(t.keyStr) === closing) this.closing.delete(t.keyStr);
        throw error;
      },
    );
    this.closing.set(t.keyStr, closing);
    return closing;
  }

  keyOf(officeAgentId: number): AgentKey | null {
    const t = this.byOffice.get(officeAgentId);
    return t ? { ...t.key } : null;
  }

  officeIdOf(key: AgentKey): number | null {
    return this.agents.get(keyOfStrings(key.hostAlias, key.agentId))?.officeId ?? null;
  }

  /**
   * O último resumo deste agente (o servidor offline mantém o último conhecido); null se ele não está no escritório.
   * A gaveta de chat abre com ele: um agente parado não manda outro `agent_updated` tão cedo.
   */
  summaryOf(key: AgentKey): AgentSummary | null {
    const summary = this.agents.get(keyOfStrings(key.hostAlias, key.agentId))?.summary;
    return summary ? { ...summary, pending: [...(Array.isArray(summary.pending) ? summary.pending : [])] } : null;
  }

  // ── Resumo de ausência (Task 7) ───────────────────────────────────────

  /** O chat deste agente foi aberto (ou deixado): o usuário viu tudo até o último evento recebido. */
  markSeen(key: AgentKey): void {
    const t = this.agents.get(keyOfStrings(key.hostAlias, key.agentId));
    if (t && this.noteSeen(t)) this.saveUi();
  }

  /** O app vai fechar: com ele aberto, o usuário viu o que chegou de cada agente (avisos, balões, chat). */
  markAllSeen(): void {
    let changed = false;
    for (const t of this.agents.values()) if (this.noteSeen(t)) changed = true;
    if (changed) this.saveUi();
  }

  /**
   * Os agentes dos servidores conectados, para o resumo de ausência: o resumo atual, o último evento visto
   * (`agents-ui.json`, null se este app nunca o mostrou) e uma leitura do histórico pelo cliente do servidor.
   */
  awayCandidates(): AwayCandidate[] {
    const out: AwayCandidate[] = [];
    for (const t of this.agents.values()) {
      const link = this.hosts.get(t.key.hostAlias);
      const client = this.clientFor(t.key.hostAlias);
      if (!link || link.offline || !client) continue;
      const agentId = t.key.agentId;
      out.push({
        summary: { ...t.summary, lastSeq: Math.max(t.summary.lastSeq, t.lastSeq) },
        lastSeenSeq: this.ui[t.keyStr]?.lastSeenSeq ?? null,
        history: (beforeSeq, limit) =>
          client.request<HistoryPage>({ type: 'agent.history', agentId, beforeSeq, limit }),
      });
    }
    return out;
  }

  // ── Serviço → escritório ──────────────────────────────────────────────

  /** Cria os que faltam, atualiza os existentes e remove os que sumiram (ou estão fechados). */
  private onWelcome(hostAlias: string, agents: AgentSummary[]): void {
    const link = this.hosts.get(hostAlias);
    if (link) link.offline = false;
    const listed = new Set<string>();
    for (const summary of agents) {
      if (!summary || typeof summary.agentId !== 'string' || summary.state === 'closed') continue;
      listed.add(summary.agentId);
      this.upsert(hostAlias, summary, { reconcile: true });
    }
    for (const t of [...this.agents.values()]) {
      if (t.key.hostAlias === hostAlias && !listed.has(t.key.agentId)) this.remove(t);
    }
  }

  private onSummary(hostAlias: string, summary: AgentSummary): void {
    if (!summary || typeof summary.agentId !== 'string') return;
    if (summary.state === 'closed') {
      const t = this.agents.get(keyOfStrings(hostAlias, summary.agentId));
      if (t) this.remove(t);
      return;
    }
    this.upsert(hostAlias, summary, { reconcile: false });
  }

  private onEvent(hostAlias: string, envelope: EventEnvelope): void {
    const t = this.agents.get(keyOfStrings(hostAlias, envelope.agentId));
    if (!t) return; // ainda sem resumo: o próximo welcome ou agent_updated traz o estado
    if (envelope.seq > t.lastSeq) t.lastSeq = envelope.seq;
    const agent = this.store.get(t.officeId);
    if (!agent) return;
    const event = envelope.event;
    switch (event.type) {
      case 'state':
        if (event.state === 'working') this.setActive(t, agent);
        else if (event.state === 'error') this.markWaiting(t, agent, true);
        else if (event.state === 'idle' || event.state === 'sleeping') this.settle(t, agent);
        else if (event.state === 'closed') this.remove(t);
        return;
      case 'assistant_message':
        if (event.source !== 'live') return; // histórico importado não anima o personagem
        if (event.model) t.liveModel = event.model;
        for (const block of event.blocks) {
          if (block.type === 'tool_use' && typeof block.id === 'string' && block.id !== '') {
            this.startTool(t, agent, block.id, block.name, block.input);
          }
        }
        return;
      case 'tool_result':
        this.finishTool(t, agent, event.toolUseId);
        return;
      case 'request':
        if (event.request.kind === 'permission') this.showPermission(t, agent, event.request);
        else this.showQuestion(t, agent, event.request);
        return;
      case 'request_resolved':
        this.resolveRequest(t, agent, event.requestId, event.outcome);
        return;
      case 'turn_end':
        this.markWaiting(t, agent, false);
        return;
      case 'context':
        this.applyContext(t, agent, event.usedTokens);
        return;
      case 'settings':
        this.setConfiguredModel(t, event.model);
        return;
      default:
    }
  }

  // ── Personagens ──────────────────────────────────────────────────────

  private upsert(hostAlias: string, summary: AgentSummary, opts: { launch?: Launch; reconcile: boolean }): Tracked {
    const existing = this.agents.get(keyOfStrings(hostAlias, summary.agentId));
    if (!existing) {
      const pendingKey = launchKey(hostAlias, summary.name);
      const pending = opts.launch ? undefined : this.launching.get(pendingKey);
      const t = this.create(hostAlias, summary, opts.launch ?? pending);
      this.reconcile(t, summary);
      if (pending) {
        pending.agent = t;
        // A resposta do agent.create não veio a tempo (createAgent já desistiu): é aqui que o chat abre.
        if (pending.timedOut) {
          this.launching.delete(pendingKey);
          this.onAgentLaunched?.({ ...t.key }, t.officeId);
        }
      }
      return t;
    }
    existing.name = summary.name;
    existing.summary = summary;
    // O welcome é a referência (o serviço pode ter recomeçado a contagem: resync); depois, só cresce.
    existing.lastSeq = opts.reconcile ? summary.lastSeq : Math.max(existing.lastSeq, summary.lastSeq);
    this.setConfiguredModel(existing, summary.model);
    if (opts.reconcile) this.reconcile(existing, summary);
    return existing;
  }

  /** Mapa §2: `createAgentState` (headless, `providerId: 'remote'`) + `assignPaletteIfNeeded` + `store.set`. */
  private create(hostAlias: string, summary: AgentSummary, launch: Launch | undefined): Tracked {
    const keyStr = keyOfStrings(hostAlias, summary.agentId);
    const room = launch?.room ?? this.roomFor(hostAlias, summary.cwd);
    let officeId = this.officeIds.get(keyStr);
    if (officeId === undefined) {
      officeId = this.store.nextAgentId.current++;
      this.officeIds.set(keyStr, officeId);
    }

    // A escolha do lançamento vale; senão, o personagem e o assento lembrados no agents-ui.json.
    const remembered = launch ? undefined : this.ui[keyStr];
    const palette = rosterPick(remembered?.palette, getPaletteCount());
    let repeat: number | undefined;
    if (palette !== undefined) {
      const worn = [...this.store.values()];
      const wanted = remembered?.repeat ?? 0;
      const taken = worn.some((other) => other.palette === palette && (other.repeat ?? 0) === wanted);
      repeat = taken ? repeatFor(palette, worn) : wanted;
    }
    const agent = createAgentState({
      id: officeId,
      sessionId: keyStr,
      projectDir: summary.cwd,
      jsonlFile: '',
      isExternal: false,
      directoryName: room.name,
      providerId: 'remote',
      hooksOnly: true,
      maxContextTokens: maxContextTokensFor(summary.model),
      ...(palette !== undefined ? { palette, repeat } : {}),
      ...(remembered?.seatId ? { seatId: remembered.seatId } : {}),
    });
    assignPaletteIfNeeded(agent, this.store, { picked: launch?.palette, directory: roomDirectory(room) });

    const t: Tracked = {
      key: { hostAlias, agentId: summary.agentId }, keyStr, officeId, roomId: room.roomId, name: summary.name,
      configuredModel: summary.model, liveModel: '', awaiting: false, requests: new Map(), summary,
      lastSeq: summary.lastSeq,
    };
    this.agents.set(keyStr, t);
    this.byOffice.set(officeId, t);
    this.rememberLook(t, agent);
    this.syncOfficeSeat(agent);
    this.store.set(officeId, agent); // → agentCreated
    return t;
  }

  private remove(t: Tracked): void {
    this.agents.delete(t.keyStr);
    this.byOffice.delete(t.officeId);
    this.closing.delete(t.keyStr);
    if (t.keyStr in this.ui) {
      delete this.ui[t.keyStr];
      this.saveUi();
    }
    this.store.delete(t.officeId); // → agentClosed (uma vez: um id ausente não emite nada)
  }

  /** Leva o personagem ao estado do resumo do serviço (welcome / criação), sem repetir o que já está na tela. */
  private reconcile(t: Tracked, summary: AgentSummary): void {
    const agent = this.store.get(t.officeId);
    if (!agent) return;
    const pending = Array.isArray(summary.pending) ? summary.pending : [];
    t.requests = new Map(pending.map((r) => [r.requestId, r.kind]));
    const permission = pending.find((r) => r.kind === 'permission');
    const question = pending.find((r) => r.kind !== 'permission');
    if (permission) {
      this.showPermission(t, agent, permission);
    } else if (agent.permissionSent) {
      agent.permissionSent = false;
      this.store.broadcast({ type: 'agentToolPermissionClear', id: t.officeId });
    }
    if (question) {
      this.showQuestion(t, agent, question);
      return;
    }
    if (permission) return;
    if (summary.state === 'working') this.setActive(t, agent);
    else if (summary.state === 'error') this.markWaiting(t, agent, true);
    else if (summary.state === 'idle' || summary.state === 'sleeping') this.settle(t, agent);
  }

  // ── Transições (mensagens do mapa §2) ─────────────────────────────────

  private setActive(t: Tracked, agent: AgentState, force = false): void {
    if (!force && !agent.isWaiting && agent.turnActive) return;
    agent.isWaiting = false;
    agent.turnActive = true;
    t.awaiting = false;
    this.store.broadcast({ type: 'agentStatus', id: t.officeId, status: 'active' });
  }

  private startTool(t: Tracked, agent: AgentState, toolId: string, toolName: string, input: unknown): void {
    if (agent.activeToolIds.has(toolId)) return;
    this.setActive(t, agent);
    const status = describeTool(toolName, input);
    agent.activeToolIds.add(toolId);
    agent.activeToolStatuses.set(toolId, status);
    agent.activeToolNames.set(toolId, toolName);
    agent.hadToolsInTurn = true;
    this.store.broadcast({
      type: 'agentToolStart', id: t.officeId, toolId, status, toolName,
      permissionActive: agent.permissionSent || undefined,
    });
  }

  private finishTool(t: Tracked, agent: AgentState, toolId: string): void {
    if (!agent.activeToolIds.has(toolId)) return;
    const toolName = agent.activeToolNames.get(toolId);
    agent.activeToolIds.delete(toolId);
    agent.activeToolStatuses.delete(toolId);
    agent.activeToolNames.delete(toolId);
    // Como o transcriptParser do vendor: o fim de uma subtarefa tira o personagem dela.
    if (toolName && claudeProvider.subagentToolNames.has(toolName)) {
      this.store.broadcast({ type: 'subagentClear', id: t.officeId, parentToolId: toolId });
    }
    this.store.broadcast({ type: 'agentToolDone', id: t.officeId, toolId });
  }

  /** `agentToolPermission` + `permissionSent`; a ferramenta do pedido fica ativa, para o balão sobreviver a uma recarga. */
  private showPermission(t: Tracked, agent: AgentState, request: PendingRequest): void {
    t.requests.set(request.requestId, 'permission');
    this.setActive(t, agent);
    if (request.toolUseId) this.startTool(t, agent, request.toolUseId, request.toolName, request.input);
    if (agent.permissionSent) return;
    agent.permissionSent = true;
    this.store.broadcast({ type: 'agentToolPermission', id: t.officeId });
  }

  /** Pergunta ou plano: `agentStatus waiting` com `awaitingInput: true`. */
  private showQuestion(t: Tracked, agent: AgentState, request: PendingRequest): void {
    t.requests.set(request.requestId, request.kind);
    if (agent.isWaiting && t.awaiting) return;
    agent.isWaiting = true;
    agent.turnActive = false;
    t.awaiting = true;
    this.store.broadcast({ type: 'agentStatus', id: t.officeId, status: 'waiting', awaitingInput: true });
  }

  private resolveRequest(t: Tracked, agent: AgentState, requestId: string, outcome: string): void {
    t.requests.delete(requestId);
    const permissionLeft = [...t.requests.values()].includes('permission');
    if (agent.permissionSent && !permissionLeft) {
      agent.permissionSent = false;
      this.store.broadcast({ type: 'agentToolPermissionClear', id: t.officeId });
    }
    // Cancelado = o agente parou (sono, erro, interrupção): o evento seguinte diz como ele ficou.
    if (outcome !== 'cancelled' && t.requests.size === 0) this.setActive(t, agent, true);
  }

  /**
   * Fim de turno (`awaitingInput` ausente = terminou) ou erro (esperando o usuário): `agentToolsClear` +
   * `agentStatus waiting`, como o `markAgentWaiting` do vendor.
   */
  private markWaiting(t: Tracked, agent: AgentState, awaitingInput: boolean): void {
    t.requests.clear();
    const shown = agent.isWaiting && t.awaiting === awaitingInput && agent.activeToolIds.size === 0 && !agent.permissionSent;
    if (shown) return;
    clearForegroundTools(agent);
    agent.permissionSent = false;
    agent.hadToolsInTurn = false;
    this.store.broadcast({ type: 'agentToolsClear', id: t.officeId });
    agent.isWaiting = true;
    agent.turnActive = false;
    t.awaiting = awaitingInput;
    this.store.broadcast({
      type: 'agentStatus', id: t.officeId, status: 'waiting', ...(awaitingInput ? { awaitingInput: true } : {}),
    });
  }

  /** `idle`/`sleeping`: um personagem ainda trabalhando ou esperando (turno interrompido, pedido cancelado) termina. */
  private settle(t: Tracked, agent: AgentState): void {
    if ((!agent.isWaiting && agent.turnActive) || t.awaiting) this.markWaiting(t, agent, false);
  }

  private applyContext(t: Tracked, agent: AgentState, usedTokens: number): void {
    if (typeof usedTokens !== 'number' || !Number.isFinite(usedTokens) || usedTokens < 0) return;
    const maxContextTokens = maxContextTokensFor(t.liveModel || t.configuredModel);
    agent.contextTokens = usedTokens;
    agent.maxContextTokens = maxContextTokens;
    agent.contextReported = true;
    this.store.broadcast({ type: 'agentContextUsage', id: t.officeId, contextTokens: usedTokens, maxContextTokens });
  }

  private setConfiguredModel(t: Tracked, model: string): void {
    if (typeof model !== 'string' || model === t.configuredModel) return;
    t.configuredModel = model;
    t.liveModel = ''; // a próxima resposta já vem do modelo novo
  }

  // ── Salas ────────────────────────────────────────────────────────────

  /** A sala da pasta do agente; sem sala, uma automática com o nome do último segmento (design §5.5). */
  private roomFor(hostAlias: string, cwd: string): Room {
    const existing = this.rooms.findByHostPath(hostAlias, cwd);
    if (existing) return existing;
    try {
      const room = this.rooms.add({ hostAlias, path: cwd, name: lastSegment(cwd) });
      this.store.broadcast({ type: 'directoriesLoaded', directories: listDirectories([], this.rooms.toDirectories()) });
      return room;
    } catch (error) {
      console.error(`[escritorio-ia] não foi possível criar a sala de ${cwd} em ${hostAlias}:`, error);
      return { roomId: '', hostAlias, path: cwd, name: lastSegment(cwd) || cwd };
    }
  }

  /** O menor `<n>` livre para `<sala> #<n>` entre os agentes da sala (e os lançamentos em andamento). */
  private nextNumber(room: Room): number {
    const prefix = `${room.name} #`;
    const used = new Set<number>();
    const note = (name: string) => {
      if (!name.startsWith(prefix)) return;
      const n = Number(name.slice(prefix.length));
      if (Number.isInteger(n) && n > 0) used.add(n);
    };
    for (const t of this.agents.values()) {
      if (t.key.hostAlias === room.hostAlias && t.roomId === room.roomId) note(t.name);
    }
    for (const [key, launch] of this.launching) {
      if (launch.room.roomId === room.roomId) note(key.slice(key.indexOf('\n') + 1));
    }
    let n = 1;
    while (used.has(n)) n++;
    return n;
  }

  // ── agents-ui.json e assentos ─────────────────────────────────────────

  private rememberLook(t: Tracked, agent: AgentState): void {
    const next = withSeen(lookOf(agent, this.ui[t.keyStr]?.seatId ?? agent.seatId), this.ui[t.keyStr]);
    if (sameLook(this.ui[t.keyStr], next)) return;
    this.ui[t.keyStr] = next;
    this.saveUi();
  }

  /** Uma gravação de assentos da página (ids do escritório) → assento de cada agente pela chave estável. */
  private rememberSeats(seats: Record<string, { seatId?: unknown }>): void {
    let changed = false;
    for (const [idStr, meta] of Object.entries(seats ?? {})) {
      const t = this.byOffice.get(Number(idStr));
      const agent = t && this.store.get(t.officeId);
      if (!t || !agent) continue;
      // Como o recordConversationLooks do vendor: só um assento de verdade substitui o lembrado.
      const seatId = typeof meta?.seatId === 'string' && meta.seatId !== '' ? meta.seatId : this.ui[t.keyStr]?.seatId;
      const next = withSeen(lookOf(agent, seatId), this.ui[t.keyStr]);
      if (sameLook(this.ui[t.keyStr], next)) continue;
      this.ui[t.keyStr] = next;
      changed = true;
    }
    if (changed) this.saveUi();
  }

  /**
   * A página que conectar depois lê o assento pelo id do escritório (`existingAgents`), e os ids mudam a cada
   * execução: a entrada deste id passa a ser a deste agente.
   */
  private syncOfficeSeat(agent: AgentState): void {
    const adapter = this.officeAdapter;
    if (!adapter) return;
    try {
      const seats = adapter.loadSeats();
      adapter.saveSeats({ ...seats, [String(agent.id)]: lookOf(agent, agent.seatId) });
    } catch (error) {
      console.error('[escritorio-ia] não foi possível atualizar os assentos do escritório:', error);
    }
  }

  /** Até onde o usuário viu este agente; true se mudou (falta gravar). */
  private noteSeen(t: Tracked): boolean {
    const current = this.ui[t.keyStr];
    if (current?.lastSeenSeq === t.lastSeq) return false;
    this.ui[t.keyStr] = { ...current, lastSeenSeq: t.lastSeq };
    return true;
  }

  private saveUi(): void {
    try {
      writeJsonAtomic(this.uiStateFile, this.ui);
    } catch (error) {
      console.error('[escritorio-ia] não foi possível gravar o agents-ui.json:', error);
    }
  }

  private guard(what: string, hostAlias: string, fn: () => void): void {
    try {
      fn();
    } catch (error) {
      console.error(`[escritorio-ia] falha ao aplicar ${what} de ${hostAlias} no escritório:`, error);
    }
  }
}

/** Limpa as ferramentas em primeiro plano (o app não tem spawns em segundo plano). */
function clearForegroundTools(agent: AgentState): void {
  agent.activeToolIds.clear();
  agent.activeToolStatuses.clear();
  agent.activeToolNames.clear();
  agent.activeSubagentToolIds.clear();
  agent.activeSubagentToolNames.clear();
}

function roomDirectory(room: Room): Directory {
  return { name: room.name, path: roomPath(room.roomId), source: 'host' };
}

function lookOf(agent: AgentState, seatId: string | undefined): Look {
  return {
    ...(agent.palette !== undefined ? { palette: agent.palette } : {}),
    ...(agent.repeat !== undefined ? { repeat: agent.repeat } : {}),
    ...(seatId ? { seatId } : {}),
  };
}

/** O personagem e o assento novos, mantendo o último evento visto. */
function withSeen(look: Look, previous: Look | undefined): Look {
  return previous?.lastSeenSeq !== undefined ? { ...look, lastSeenSeq: previous.lastSeenSeq } : look;
}

function sameLook(a: Look | undefined, b: Look): boolean {
  return !!a && a.palette === b.palette && a.repeat === b.repeat && a.seatId === b.seatId
    && a.lastSeenSeq === b.lastSeenSeq;
}

function readUi(file: string): Record<string, Look> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return {}; // ausente ou ilegível
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const ui: Record<string, Look> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    const look: Look = {};
    if (Number.isInteger(v.palette) && (v.palette as number) >= 0) look.palette = v.palette as number;
    if (Number.isInteger(v.repeat) && (v.repeat as number) >= 0) look.repeat = v.repeat as number;
    if (typeof v.seatId === 'string' && v.seatId !== '') look.seatId = v.seatId;
    if (Number.isSafeInteger(v.lastSeenSeq) && (v.lastSeenSeq as number) >= 0) look.lastSeenSeq = v.lastSeenSeq as number;
    ui[key] = look;
  }
  return ui;
}

/** O adaptador do escritório, igual, exceto que cada `saveSeats` também é entregue a `onSeats`. */
function withSeatTap(
  inner: StateAdapter,
  onSeats: (seats: Record<string, { seatId?: unknown }>) => void,
): StateAdapter {
  return {
    loadAgents: () => inner.loadAgents(),
    saveAgents: (agents) => inner.saveAgents(agents),
    loadSeats: () => inner.loadSeats(),
    saveSeats: (seats) => {
      inner.saveSeats(seats);
      onSeats(seats);
    },
    loadCardOrder: () => inner.loadCardOrder?.() ?? [],
    saveCardOrder: (order) => inner.saveCardOrder?.(order),
    getSetting: (key, defaultValue) => inner.getSetting(key, defaultValue),
    setSetting: (key, value) => inner.setSetting(key, value),
  };
}
