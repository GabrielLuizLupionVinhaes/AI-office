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
