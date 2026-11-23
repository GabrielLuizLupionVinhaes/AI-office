// escritorio-ia: arquivo novo. Lógica pura das conversas antigas e do painel de salas (testável sem DOM).
import type { SessionSummary } from './api.js';

/** Páginas de conversas: de 30 em 30. */
export const SESSIONS_PAGE = 30;
/** Uma conversa alterada há menos que isto pode estar aberta no VS Code: o padrão é abrir uma cópia. */
export const RECENT_MS = 10 * 60 * 1000;

export function isRecent(lastModified: number, now: number): boolean {
  return now - lastModified < RECENT_MS;
}

/** O padrão ao importar: `true` = `Abrir uma cópia` (recente), `false` = `Continuar a conversa`. */
export function defaultFork(lastModified: number, now: number): boolean {
  return isRecent(lastModified, now);
}

/** `há 5 min`, `há 3 h`, `há 2 d`. */
export function agoText(lastModified: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - lastModified) / 60_000));
  if (minutes < 1) return 'há instantes';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  return `há ${Math.floor(hours / 24)} d`;
}

export function sizeText(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

/** `há 5 min · 2 KB · main` (só as partes que existem). */
export function sessionMeta(s: SessionSummary, now: number): string {
  return [agoText(s.lastModified, now), sizeText(s.fileSize), s.gitBranch].filter((p): p is string => !!p).join(' · ');
}

/** A sala só pode ser removida sem agentes abertos. */
export function canRemoveRoom(openAgents: number): boolean {
  return openAgents === 0;
}

export function blockedRemovalText(openAgents: number): string {
  return openAgents === 1
    ? 'Feche o agente desta sala para removê-la.'
    : `Feche os ${openAgents} agentes desta sala para removê-la.`;
}
