// escritorio-ia: arquivo novo. Lógica pura da gaveta de chat (testável sem DOM).
import type { AgentKey, AgentSummary, EscritorioApi, HostState, Room } from './api.js';

/** Sala ou estado ainda desconhecidos (sem resumo do agente). */
const UNKNOWN = '—';

const AGENT_STATE_TEXT: Record<string, string> = {
  idle: 'parado',
  working: 'trabalhando',
  waiting: 'esperando você',
  sleeping: 'dormindo',
  error: 'erro',
  closed: 'encerrado',
};

/** Chave do agente remoto deste personagem, ou null (sem app, ou agente que não é remoto). */
export async function openChatFor(
  api: EscritorioApi | undefined,
  officeAgentId: number,
): Promise<AgentKey | null> {
  if (!api) return null;
  try {
    return await api.chat.keyOf(officeAgentId);
  } catch {
    return null;
  }
}

/** Informa ao app qual chat está visível; a função devolvida informa `null` (fechar/desmontar). */
export function applyChatFocus(api: EscritorioApi | undefined, key: AgentKey | null): () => void {
  if (!api || !key) return () => {};
  api.chat.setFocused(key);
  return () => api.chat.setFocused(null);
}

export interface ChatHeader {
  title: string;
  room: string;
  status: string;
  offline: boolean;
}

export function chatHeader(input: {
  name: string;
  hostAlias: string;
  roomPath: string;
  agentState: string;
  hostState: HostState | undefined;
}): ChatHeader {
  const offline = input.hostState !== 'connected';
  return {
    title: input.name,
    room: `${input.hostAlias} · ${input.roomPath}`,
    status: offline ? 'servidor offline' : (AGENT_STATE_TEXT[input.agentState] ?? input.agentState),
    offline,
  };
}

/**
 * O cabeçalho da gaveta. Sem resumo do agente, sala e estado ficam `—`: adivinhar (a primeira sala do servidor,
 * "parado") mostraria a sala errada, ou um agente trabalhando como parado.
 */
export function headerFor(input: {
  officeAgentId: number;
  key: AgentKey;
  summary: AgentSummary | null;
  rooms: Room[];
  hostState: HostState | undefined;
}): ChatHeader {
  const { summary } = input;
  let roomPath = UNKNOWN;
  if (summary) {
    const cwd = summary.cwd;
    const mine = input.rooms.filter((r) => r.hostAlias === input.key.hostAlias);
    const room = mine.find((r) => r.path === cwd) ?? mine.find((r) => cwd.startsWith(`${r.path}/`));
    roomPath = room?.path ?? cwd;
  }
  return chatHeader({
    name: summary?.name ?? `Agente ${input.officeAgentId}`,
    hostAlias: input.key.hostAlias,
    roomPath,
    agentState: summary?.state ?? UNKNOWN,
    hostState: input.hostState,
  });
}

/**
 * O resumo do agente aberto: o último que o app viu (`chat.summaryOf`, ao abrir) e depois os novos
 * (`onAgentSummary`). Um resumo ao vivo que chegue antes da resposta vale mais que ela. A função devolvida para.
 */
export function followSummary(
  api: EscritorioApi | undefined,
  key: AgentKey,
  apply: (summary: AgentSummary) => void,
): () => void {
  if (!api) return () => {};
  let active = true;
  let live = false;
  const off = api.chat.onAgentSummary((k, s) => {
    if (!active || k.hostAlias !== key.hostAlias || k.agentId !== key.agentId) return;
    live = true;
    apply(s);
  });
  void api.chat.summaryOf(key).then(
    (s) => {
      if (active && !live && s) apply(s);
    },
    () => {},
  );
  return () => {
    active = false;
    off();
  };
}
