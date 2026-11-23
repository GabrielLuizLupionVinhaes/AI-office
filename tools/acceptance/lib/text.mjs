// Funções puras do roteiro de aceite: contagem nas respostas, escolha da conversa antiga, linhas do registro e o que
// pode ou não ir para o console.

/**
 * A maior contagem `1, 2, …, k` seguida (sem buracos nem números fora de ordem no meio) entre os números do texto.
 * Um texto que começa com "de 1 a 300:" e depois conta direito vale: a sequência é procurada em qualquer ponto.
 */
export function longestCountFromOne(text) {
  const numbers = (typeof text === 'string' ? text.match(/\d+/g) ?? [] : []).map(Number);
  let best = 0;
  for (let i = 0; i < numbers.length; i++) {
    if (numbers[i] !== 1) continue;
    let k = 1;
    while (i + k < numbers.length && numbers[i + k] === k + 1) k++;
    if (k > best) best = k;
  }
  return best;
}

/** O texto conta de 1 até `n` (ou além), em ordem e sem buracos. */
export function countsTo(text, n) {
  return longestCountFromOne(text) >= n;
}

export const CONVERSATION_SIZE_LIMIT = 5 * 1024 * 1024;

/**
 * A conversa antiga do passo 7 (Ruling P4-R8): da primeira página, a mais recente com menos de 5 MB; senão a menor
 * listada. Sem nenhum tamanho conhecido, a mais recente (`unknownSize`).
 * @param {Array<{ sessionId: string, lastModified: number, fileSize: number | null }>} sessions
 */
export function pickConversation(sessions) {
  const list = (Array.isArray(sessions) ? sessions : []).filter((s) => s && typeof s.sessionId === 'string');
  if (list.length === 0) return null;
  const byRecent = [...list].sort((a, b) => b.lastModified - a.lastModified);
  const sized = byRecent.filter((s) => typeof s.fileSize === 'number' && Number.isFinite(s.fileSize) && s.fileSize >= 0);
  const small = sized.find((s) => s.fileSize < CONVERSATION_SIZE_LIMIT);
  if (small) return { session: small, rule: 'mais recente com menos de 5 MB' };
  if (sized.length > 0) {
    const smallest = sized.reduce((a, b) => (b.fileSize < a.fileSize ? b : a));
    return { session: smallest, rule: 'nenhuma com menos de 5 MB: a menor listada' };
  }
  return { session: byRecent[0], rule: 'tamanhos desconhecidos: a mais recente', unknownSize: true };
}

/** `2,3 MB`, `120 KB`, `?`. */
export function sizeLabel(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '?';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

/**
 * Tudo o que vai para o console passa por aqui: uma linha, sem a senha, sem token (64 hex ou `token=`), sem URL
 * do escritório com token e de tamanho limitado.
 */
export function redact(text, secrets = []) {
  let out = String(text ?? '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 3) out = out.split(secret).join('<senha>');
  }
  return out
    .replace(/[\r\n]+/g, ' ')
    .replace(/([?&#]token=)[^&#\s"']*/gi, '$1<oculto>')
    .replace(/\b[0-9a-f]{64}\b/gi, '<oculto>')
    .slice(0, 400);
}

/** A primeira linha de uma mensagem de erro (o Playwright junta um "Call log" longo depois). */
export function errorLine(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? 'erro sem mensagem';
}

/** As linhas do registro de aceite (sem as vazias). */
export function logLines(content) {
  return String(content ?? '').split(/\r?\n/).filter((line) => line.trim() !== '');
}

/** Alguma linha `NOTIFY <tipo> …` depois de `fromLine`? */
export function findNotify(lines, kind, fromLine = 0) {
  return lines.slice(fromLine).find((line) => line.startsWith(`NOTIFY ${kind} `)) ?? null;
}

/**
 * O aviso do passo 5 chegou ao usuário? Uma linha `NOTIFY <tipo>` sem `NOTIFY_FAILED <tipo>` depois de `fromLine`,
 * ou `NOTIFY_FAILED <tipo>` mais `FLASH <tipo>` (a barra de tarefas piscou no lugar do aviso do Windows).
 * Devolve a linha que prova, ou null.
 */
export function findNotified(lines, kind, fromLine = 0) {
  const after = lines.slice(fromLine);
  const failed = after.some((line) => line.startsWith(`NOTIFY_FAILED ${kind} `));
  if (failed) {
    return after.some((line) => line === `FLASH ${kind}`) ? `FLASH ${kind} (o aviso do Windows falhou)` : null;
  }
  return findNotify(after, kind);
}

/** A linha `AWAY …` com `terminou`/`terminaram`, depois de `fromLine`. */
export function findAwayFinished(lines, fromLine = 0) {
  return lines.slice(fromLine).find((line) => line.startsWith('AWAY ') && /\bterminou\b|\bterminaram\b/.test(line)) ?? null;
}

/** Um caminho só com ASCII imprimível (o app e o Chromium recebem a pasta temporária pelo ambiente). */
export function isAsciiPath(p) {
  return typeof p === 'string' && p !== '' && /^[\x20-\x7e]+$/.test(p);
}

/**
 * Os itens do chat depois da última mensagem do usuário com este texto (o turno dela): `null` se a mensagem não
 * está na lista.
 */
export function turnAfter(items, userText) {
  const want = userText.trim();
  let at = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind === 'chat-user' && items[i].text.trim() === want) {
      at = i;
      break;
    }
  }
  return at === -1 ? null : items.slice(at + 1);
}

/** O texto das respostas de um turno (as partes sem streaming, juntas). */
export function answerText(turnItems) {
  return turnItems.filter((i) => i.kind === 'chat-assistant').map((i) => i.text).join('\n');
}

/** Ferramentas que escrevem: num turno negado, nenhuma pode ter terminado sem erro. */
export const WRITING_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash']);
