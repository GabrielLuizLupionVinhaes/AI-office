/**
 * Para onde a janela pode ir (Global Constraints: a navegação para fora de `http://127.0.0.1:<porta>` é bloqueada;
 * Review Focus 5: um link externo abre no navegador do sistema, nunca dentro da janela). Puro: o `main.ts` liga
 * estas funções ao `will-navigate`, ao `setWindowOpenHandler` e ao `shell.openExternal`.
 */

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** A origem (`http://127.0.0.1:<porta>`) de uma URL, ou null se ela não for válida. */
export function originOf(url: string): string | null {
  const parsed = parse(url);
  return parsed && parsed.origin !== 'null' ? parsed.origin : null;
}

/** Só a origem do escritório fica dentro da janela (qualquer caminho, query ou âncora). */
export function isAllowedNavigation(url: string, officeOrigin: string): boolean {
  const origin = originOf(url);
  return origin !== null && origin === officeOrigin;
}

/** Um link da web (`http`/`https`): o único tipo que o app entrega ao navegador do sistema. */
export function isExternalWebUrl(url: string): boolean {
  const parsed = parse(url);
  return parsed !== null && (parsed.protocol === 'http:' || parsed.protocol === 'https:');
}

/**
 * `will-navigate`: devolve se a janela pode seguir. Um link da web de outra origem vai para o navegador do
 * sistema; `file:`, `javascript:` e outros esquemas não vão a lugar nenhum.
 */
export function routeNavigation(url: string, officeOrigin: string, openExternal: (url: string) => void): boolean {
  if (isAllowedNavigation(url, officeOrigin)) return true;
  if (isExternalWebUrl(url)) openExternal(url);
  return false;
}

/** `setWindowOpenHandler`: o app nunca abre outra janela; um link da web de outra origem vai para o navegador. */
export function routeWindowOpen(
  url: string, officeOrigin: string, openExternal: (url: string) => void,
): { action: 'deny' } {
  if (!isAllowedNavigation(url, officeOrigin) && isExternalWebUrl(url)) openExternal(url);
  return { action: 'deny' };
}

// ── Proteções da página (Plano 3 M7): o chat mostra texto vindo dos agentes ────────────────────────────

/**
 * A Content-Security-Policy da origem do escritório. Nada de script inline nem `eval`; rede só para a própria
 * origem e o WebSocket local. Além da base pedida, `worker-src 'self' blob:`: o relógio da música do vendor
 * (`musicEngine.ts`) roda num Worker criado de um Blob, e sem isso cai num `setInterval` com uma violação no console.
 * Estilos inline ficam permitidos (o React e o xterm os usam).
 */
export const OFFICE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws://127.0.0.1:*",
  "worker-src 'self' blob:",
  // "Minhas músicas": o áudio vem só do esquema do app, que entrega um arquivo listado por número (myMusic.ts).
  "media-src 'self' escritorio-music:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * `session.webRequest.onHeadersReceived`: toda resposta da origem do escritório leva a CSP do app (uma CSP que o
 * servidor mande é trocada; os outros cabeçalhos ficam). Devolve null para respostas de fora, que não mudam.
 */
export function officeResponseHeaders(
  url: string, headers: Record<string, string[]> | undefined, officeOrigin: string,
): Record<string, string[]> | null {
  if (!isAllowedNavigation(url, officeOrigin)) return null;
  const out: Record<string, string[]> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (name.toLowerCase() !== 'content-security-policy') out[name] = value;
  }
  out['Content-Security-Policy'] = [OFFICE_CSP];
  return out;
}

/**
 * `will-frame-navigate`: a janela principal fica com o `will-navigate` (que manda os links da web para o navegador
 * do sistema); um frame interno só navega dentro do escritório e nunca abre nada fora.
 */
export function allowFrameNavigation(url: string, isMainFrame: boolean, officeOrigin: string): boolean {
  return isMainFrame || isAllowedNavigation(url, officeOrigin);
}

/**
 * Permissões da web (pedido e consulta): só a cópia para a área de transferência (o `Copiar` dos blocos de código),
 * e só pelo escritório. Os avisos do app são do processo principal (`Notification` do Electron), não da página.
 * `requesting` é a URL (pedido) ou a origem (consulta) de quem pede.
 */
export function allowWebPermission(permission: string, requesting: string | undefined, officeOrigin: string): boolean {
  return permission === 'clipboard-sanitized-write' && typeof requesting === 'string'
    && isAllowedNavigation(requesting, officeOrigin);
}
