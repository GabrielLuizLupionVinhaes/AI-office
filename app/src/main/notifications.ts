import type { AgentEvent, EventEnvelope } from '@escritorio-ia/protocol';
import type { AgentKey } from './remoteBridge.js';

export const NOTIFICATION_TITLE = 'Escritório de IAs';

export interface NotificationText { title: string; body: string }

/** O texto do aviso de um evento, ou null se o evento não vira aviso. */
export function notificationBody(event: AgentEvent, agentName: string): string | null {
  switch (event.type) {
    case 'request':
      if (event.request.kind === 'permission') return `${agentName}: pede permissão para ${event.request.toolName}`;
      if (event.request.kind === 'question') return `${agentName}: fez uma pergunta`;
      return `${agentName}: quer aprovar um plano`;
    case 'turn_end':
      return event.isError ? `${agentName}: parou com erro` : `${agentName}: terminou`;
    default:
      return null;
  }
}

const sameKey = (a: AgentKey | null, b: AgentKey) => a !== null && a.hostAlias === b.hostAlias && a.agentId === b.agentId;

/**
 * Avisa de um pedido ou de um fim de turno, a menos que o usuário já esteja olhando: o chat do agente aberto
 * (`chat.setFocused`) E a janela com foco.
 */
export function decideNotification(input: {
  key: AgentKey; envelope: EventEnvelope; agentName: string; focusedKey: AgentKey | null; windowFocused: boolean;
}): NotificationText | null {
  if (input.windowFocused && sameKey(input.focusedKey, input.key)) return null;
  const body = notificationBody(input.envelope.event, input.agentName);
  return body === null ? null : { title: NOTIFICATION_TITLE, body };
}

export interface NotifierDeps {
  /** Mostra o aviso (no app, `Notification` do Electron); `onClick` roda quando o usuário clica nele. */
  show(note: NotificationText, onClick: () => void): void;
  focusWindow(): void;
  /** `window.escritorio.onOpenChat`. */
  openChat(officeAgentId: number): void;
  officeIdOf(key: AgentKey): number | null;
  focusedKey(): AgentKey | null;
  windowFocused(): boolean;
}

/** Liga a decisão aos avisos: clicar foca a janela e abre o chat do agente (se ele ainda estiver no escritório). */
export function createNotifier(deps: NotifierDeps): (key: AgentKey, envelope: EventEnvelope, agentName: string) => void {
  return (key, envelope, agentName) => {
    const note = decideNotification({
      key, envelope, agentName, focusedKey: deps.focusedKey(), windowFocused: deps.windowFocused(),
    });
    if (!note) return;
    const target = { ...key };
    deps.show(note, () => {
      deps.focusWindow();
      const officeId = deps.officeIdOf(target);
      if (officeId !== null) deps.openChat(officeId);
    });
  };
}
