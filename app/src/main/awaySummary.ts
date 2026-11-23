/**
 * O resumo do que aconteceu com o app fechado (Global Constraints, Ruling P4-R4): um aviso por abertura do app,
 * dentro do escritório, depois que os servidores conectam. `finished` conta os agentes com algum fim de turno sem
 * erro depois do último evento que o usuário viu (`lastSeenSeq`, no agents-ui.json); `waiting` conta os que esperam
 * o usuário agora. Puro, menos `watchAway`, que só liga as peças.
 */
import type { AgentEvent, AgentSummary, EventEnvelope } from '@escritorio-ia/protocol';

export interface AwayCounts { finished: number; waiting: number }

/** Páginas de `agent.history` lidas por agente, no máximo (as mais novas). */
export const AWAY_PAGE_SIZE = 200;
export const AWAY_MAX_PAGES = 2;

export interface HistoryPage { events: EventEnvelope[]; hasMore: boolean }
export type HistoryFn = (beforeSeq: number | null, limit: number) => Promise<HistoryPage>;

export function summarizeAway(
  agents: Array<{ summary: AgentSummary; eventsSinceLastSeen: AgentEvent[] }>,
): AwayCounts | null {
  let finished = 0;
  let waiting = 0;
  for (const agent of agents) {
    if (agent.eventsSinceLastSeen.some((e) => e.type === 'turn_end' && !e.isError)) finished++;
    if (agent.summary.state === 'waiting') waiting++;
  }
  return finished === 0 && waiting === 0 ? null : { finished, waiting };
}

/** `Enquanto você estava fora: <n> terminaram, <m> esperam você.` (singular para 1: `1 terminou`, `1 espera você`), só com as partes maiores que zero. */
export function awayText(counts: AwayCounts | null): string | null {
  if (!counts) return null;
  const parts: string[] = [];
  if (counts.finished > 0) parts.push(counts.finished === 1 ? '1 terminou' : `${counts.finished} terminaram`);
  if (counts.waiting > 0) parts.push(counts.waiting === 1 ? '1 espera você' : `${counts.waiting} esperam você`);
  return parts.length === 0 ? null : `Enquanto você estava fora: ${parts.join(', ')}.`;
}

/**
 * Os eventos depois de `lastSeenSeq`, em ordem, das páginas mais novas do histórico: para ao chegar a ele, quando
 * não há mais páginas ou depois de `AWAY_MAX_PAGES` (os fins de turno que importam são os mais recentes).
 */
export async function eventsSince(history: HistoryFn, lastSeenSeq: number): Promise<AgentEvent[]> {
  const found: EventEnvelope[] = [];
  let beforeSeq: number | null = null;
  for (let page = 0; page < AWAY_MAX_PAGES; page++) {
    const { events, hasMore } = await history(beforeSeq, AWAY_PAGE_SIZE);
    const newer = events.filter((e) => e.seq > lastSeenSeq);
    found.push(...newer);
    if (!hasMore || events.length === 0 || newer.length < events.length) break;
    beforeSeq = Math.min(...events.map((e) => e.seq));
  }
  return found.sort((a, b) => a.seq - b.seq).map((e) => e.event);
}

export interface AwayCandidate {
  summary: AgentSummary;
  /** O último evento que o usuário viu; null para um agente que este app nunca mostrou (só conta em `waiting`). */
  lastSeenSeq: number | null;
  history: HistoryFn;
}

/** Lê o histórico só de quem tem algo novo desde a última vez (um de cada vez) e resume. */
export async function collectAway(
  candidates: AwayCandidate[], log?: (message: string, error?: unknown) => void,
): Promise<AwayCounts | null> {
  const agents: Array<{ summary: AgentSummary; eventsSinceLastSeen: AgentEvent[] }> = [];
  for (const candidate of candidates) {
    const { summary, lastSeenSeq } = candidate;
    let events: AgentEvent[] = [];
    if (lastSeenSeq !== null && summary.lastSeq > lastSeenSeq) {
      try {
        events = await eventsSince(candidate.history, lastSeenSeq);
      } catch (error) {
        log?.(`resumo de ausência: histórico de ${summary.name} indisponível`, error);
      }
    }
    agents.push({ summary, eventsSinceLastSeen: events });
  }
  return summarizeAway(agents);
}

interface HostsLike {
  list(): Array<{ status: { state: string } }>;
  onChange(fn: (hosts: Array<{ status: { state: string } }>) => void): () => void;
}

const anyConnected = (hosts: Array<{ status: { state: string } }>) =>
  hosts.some((host) => host.status.state === 'connected');

/**
 * Uma vez por abertura do app: quando a conexão automática termina com algum servidor conectado, ou no primeiro que
 * conectar depois (um que pediu senha). Reconexões e outros servidores não repetem o aviso. A função devolvida para.
 */
export function watchAway(deps: {
  hosts: HostsLike;
  /** O fim da conexão automática (HostManager.autoConnect). */
  autoConnected: Promise<void>;
  /** O texto do aviso, ou null se nada aconteceu. */
  compute(): Promise<string | null>;
  show(text: string): void;
  log?(message: string, error?: unknown): void;
}): () => void {
  let done = false;
  let off: (() => void) | null = null;
  const stopListening = () => {
    off?.();
    off = null;
  };
  const run = () => {
    if (done) return;
    done = true;
    stopListening();
    deps.compute().then(
      (text) => {
        if (text) deps.show(text);
      },
      (error: unknown) => deps.log?.('resumo de ausência falhou', error),
    );
  };
  void deps.autoConnected.catch(() => {}).then(() => {
    if (done) return;
    if (anyConnected(deps.hosts.list())) {
      run();
      return;
    }
    off = deps.hosts.onChange((hosts) => {
      if (anyConnected(hosts)) run();
    });
  });
  return () => {
    done = true;
    stopListening();
  };
}
