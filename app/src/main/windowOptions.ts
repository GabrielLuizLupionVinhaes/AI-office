import { MOBILE_MEDIA_QUERY } from '../../../vendor/pixel-agents/webview-ui/src/constants.js';

/** Abaixo disto a página não fica apertada demais (a consulta móvel do vendor só olha a largura). */
const MIN_CONTENT_HEIGHT = 600;

/** A maior largura (px) dos `max-width` de uma media query: abaixo dela a casca móvel pode valer. */
export function mobileBreakpointPx(query: string): number {
  const widths = [...query.matchAll(/max-width:\s*(\d+)px/g)].map((m) => Number(m[1]));
  if (widths.length === 0) throw new Error(`A consulta não tem max-width: ${query}`);
  return Math.max(...widths);
}

/**
 * Tamanho da janela. A página nunca fica estreita a ponto de o webview trocar para a casca móvel
 * (`MOBILE_MEDIA_QUERY`, que não tem a gaveta de chat), nem numa tela de toque: o mínimo vale para a página
 * (`useContentSize`), não para a moldura.
 */
export function windowSizeOptions(): {
  width: number; height: number; minWidth: number; minHeight: number; useContentSize: true;
} {
  return {
    width: 1400,
    height: 900,
    minWidth: mobileBreakpointPx(MOBILE_MEDIA_QUERY) + 1,
    minHeight: MIN_CONTENT_HEIGHT,
    useContentSize: true,
  };
}
