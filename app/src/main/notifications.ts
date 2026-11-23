import type { AgentEvent, EventEnvelope } from '@escritorio-ia/protocol';
import type { AgentKey } from './remoteBridge.js';

export const NOTIFICATION_TITLE = 'Escritório de IAs';

export interface NotificationText { title: string; body: string }

/** O tipo do aviso (para o registro do aceite): o do pedido, ou o fim do turno com ou sem erro. */
export type NotificationKind = 'permission' | 'question' | 'plan' | 'turn_end' | 'turn_error';

/** O que o aviso diz depois do nome do agente, e o tipo dele; null se o evento não vira aviso. */
export function notificationDetail(event: AgentEvent): { kind: NotificationKind; detail: string } | null {
  switch (event.type) {
    case 'request':
      if (event.request.kind === 'permission') {
        return { kind: 'permission', detail: `pede permissão para ${event.request.toolName}` };
      }
      if (event.request.kind === 'question') return { kind: 'question', detail: 'fez uma pergunta' };
      return { kind: 'plan', detail: 'quer aprovar um plano' };
    case 'turn_end':
      return event.isError ? { kind: 'turn_error', detail: 'parou com erro' } : { kind: 'turn_end', detail: 'terminou' };
    default:
      return null;
  }
}

/** O texto do aviso de um evento, ou null se o evento não vira aviso. */
export function notificationBody(event: AgentEvent, agentName: string): string | null {
  const info = notificationDetail(event);
  return info === null ? null : `${agentName}: ${info.detail}`;
}

/**
 * Entrega o aviso: tenta o do Windows (`toast`, que chama `onFailed` se o Windows o recusar, por exemplo com os avisos
 * desligados) e, se não houver suporte ou ele falhar, pede para a barra de tarefas piscar (`flash`).
 */
export function deliverNotification(input: {
  supported: boolean;
  kind: NotificationKind;
  toast: (onFailed: () => void) => void;
  flash: (kind: NotificationKind) => void;
}): void {
  if (!input.supported) {
    input.flash(input.kind);
    return;
  }
  input.toast(() => input.flash(input.kind));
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
  /**
   * Mostra o aviso (no app, `Notification` do Electron); `onClick` roda quando o usuário clica nele. `info` é o tipo
   * e o texto sem o nome do agente (para o registro do aceite).
   */
  show(note: NotificationText, onClick: () => void, info: { kind: NotificationKind; detail: string }): void;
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
    const info = notificationDetail(envelope.event);
    if (!note || !info) return;
    const target = { ...key };
    deps.show(note, () => {
      deps.focusWindow();
      const officeId = deps.officeIdOf(target);
      if (officeId !== null) deps.openChat(officeId);
    }, info);
  };
}
