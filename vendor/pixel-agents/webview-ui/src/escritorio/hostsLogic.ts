// escritorio-ia: arquivo novo. Lógica pura da barra de servidores e da senha (testável sem DOM).
import type { HostState, HostView } from './api.js';

const TEXTS: Record<HostState, string> = {
  idle: 'desconectado',
  connected: 'conectado',
  connecting: 'conectando…',
  installing: 'conectando…',
  tunneling: 'conectando…',
  reconnecting: 'reconectando…',
  needs_password: 'precisa de senha',
  auth_required: 'precisa de senha',
  host_key_changed: 'identidade do servidor mudou',
  unsupported: 'servidor não suportado',
  error: 'erro',
};

export function statusText(state: HostState): string {
  return TEXTS[state];
}

export type ChipAction = 'password' | 'connect' | 'confirmDisconnect' | 'none';

/**
 * O que clicar no chip faz. Conectado, pergunta antes: o chip também é só um rótulo de estado. Parado ou em erro,
 * conecta direto só se o app já sabe como entrar (senha lembrada ou um login só com a chave antes); senão abre o
 * diálogo de senha, onde o campo em branco é a escolha de entrar com chave: um servidor desconhecido nunca recebe
 * uma tentativa só com a chave que o usuário não pediu (os servidores são compartilhados).
 */
export function chipAction(host: HostView): ChipAction {
  switch (host.status.state) {
    case 'needs_password':
    case 'auth_required':
      return 'password';
    case 'connected':
      return 'confirmDisconnect';
    case 'error':
    case 'unsupported':
    case 'idle':
      return host.rememberedPassword || host.keyAuth ? 'connect' : 'password';
    default:
      return 'none'; // host_key_changed (só a mensagem) e estados em andamento
  }
}

/** Estados em que o app ainda não sabe que o servidor pede senha: a senha em branco (só a chave) vale. */
const KEY_LOGIN_STATES: readonly HostState[] = ['idle', 'error', 'unsupported'];
/** Estados em que o diálogo de senha ainda serve; fora deles (conectando, conectado…) ele fecha. */
const DIALOG_STATES: readonly HostState[] = [...KEY_LOGIN_STATES, 'needs_password', 'auth_required'];

/** O diálogo de senha deste servidor aceita o campo em branco (entrar só com a chave SSH). */
export function keyLoginAllowed(host: HostView | undefined): boolean {
  return host !== undefined && KEY_LOGIN_STATES.includes(host.status.state);
}

/** O diálogo de senha continua aberto neste estado. */
export function dialogStillUseful(state: HostState | undefined): boolean {
  return state !== undefined && DIALOG_STATES.includes(state);
}

export interface ChipHandlers {
  connect(alias: string): void;
  askPassword(alias: string): void;
  /** Abre o balão `Desconectar de <alias>?`; só o botão `Desconectar` dele desconecta. */
  askDisconnect(alias: string): void;
}

/** O clique no chip. Nunca desconecta direto. */
export function onChipClick(host: HostView, handlers: ChipHandlers): void {
  const action = chipAction(host);
  if (action === 'password') handlers.askPassword(host.alias);
  else if (action === 'connect') handlers.connect(host.alias);
  else if (action === 'confirmDisconnect') handlers.askDisconnect(host.alias);
}

export function disconnectQuestion(alias: string): string {
  return `Desconectar de ${alias}?`;
}

/** O servidor do balão de desconectar, enquanto ele continua conectado; senão nenhum (a pergunta perdeu o sentido). */
export function confirmTarget(hosts: HostView[], confirmFor: string | null): string | null {
  if (confirmFor === null) return null;
  return hosts.some((h) => h.alias === confirmFor && h.status.state === 'connected') ? confirmFor : null;
}

/** Dica do chip: a mensagem do estado e, se houver, o aviso de atualização pendente. */
export function chipTitle(host: HostView): string {
  const parts: string[] = [];
  if (host.status.message) parts.push(host.status.message);
  if (host.status.deferredUpdate) parts.push('atualização pendente');
  return parts.join(' · ');
}

/** Servidores que aparecem na barra: com sala ou conectados. */
export function visibleHosts(hosts: HostView[]): HostView[] {
  return hosts.filter((h) => h.inUse || h.status.state === 'connected');
}

export interface PasswordFormState {
  value: string;
  remember: boolean;
}

export const EMPTY_PASSWORD_FORM: PasswordFormState = { value: '', remember: false };

/**
 * Envia a senha (se houver) e devolve o formulário já limpo. Campo vazio: com `onKeyOnly` (o servidor pode entrar
 * só com a chave), conecta sem senha; sem ele, não faz nada.
 */
export function submitPassword(
  state: PasswordFormState,
  onSubmit: (value: string, remember: boolean) => void,
  onKeyOnly?: () => void,
): PasswordFormState {
  if (state.value === '') {
    if (!onKeyOnly) return state;
    onKeyOnly();
    return EMPTY_PASSWORD_FORM;
  }
  onSubmit(state.value, state.remember);
  return EMPTY_PASSWORD_FORM;
}
