// escritorio-ia: arquivo novo. Lógica pura da gaveta de chat (testável sem DOM).
import type { AgentKey, EscritorioApi, HostState } from './api.js';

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
