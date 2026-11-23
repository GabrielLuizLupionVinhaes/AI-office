// escritorio-ia: arquivo novo. Lógica pura do aviso de falha ao criar ou fechar um agente remoto. O servidor do
// escritório responde só à janela que pediu: `directoryRejected` com `launch: true` (o "+ Agent") e
// `agentCloseRejected` (dispensar). Sem isso, a falha (servidor offline, erro do serviço) não aparecia.

const MAX_REASON = 300;

/**
 * O motivo como o processo principal o mandou (a mensagem do erro), só a primeira linha: nunca uma pilha, e nada
 * com cara de token (64 hex, `token=`).
 */
export function cleanReason(reason: unknown): string {
  if (typeof reason !== 'string') return 'erro desconhecido';
  const first = (reason.split(/\r?\n/)[0] ?? '').trim();
  if (first === '') return 'erro desconhecido';
  const safe = first
    .replace(/([?&]token=)[^&#\s]*/gi, '$1<oculto>')
    .replace(/\b[0-9a-f]{64}\b/gi, '<oculto>');
  return safe.length > MAX_REASON ? `${safe.slice(0, MAX_REASON - 1)}…` : safe;
}

/** O texto do aviso para uma mensagem do servidor do escritório, ou null se ela não é uma dessas falhas. */
export function remoteFailureText(message: unknown): string | null {
  if (typeof message !== 'object' || message === null) return null;
  const msg = message as { type?: unknown; reason?: unknown; launch?: unknown };
  if (msg.type === 'directoryRejected' && msg.launch === true) {
    return `Não foi possível criar o agente: ${cleanReason(msg.reason)}`;
  }
  if (msg.type === 'agentCloseRejected') {
    return `Não foi possível fechar o agente: ${cleanReason(msg.reason)}`;
  }
  return null;
}
