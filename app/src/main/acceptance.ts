/**
 * Ganchos do roteiro automático de aceite (tools/acceptance). Sem as variáveis de ambiente abaixo, nada aqui muda o
 * comportamento do app:
 * - `ESCRITORIO_HIDDEN_WINDOW=1`: a janela nunca aparece (nem ao ficar pronta, nem pelo clique num aviso). O resto
 *   segue igual, inclusive a conexão automática (ao contrário do `--smoke`).
 * - `ESCRITORIO_ACCEPTANCE_LOG=<arquivo>` (caminho absoluto): uma linha por aviso do Windows mostrado
 *   (`NOTIFY <tipo> <texto sem o nome do agente>`, no evento `show` do Electron) e uma por resumo de ausência
 *   (`AWAY <texto>`), mais `NOTIFY_FAILED <tipo> <erro>` quando o Windows recusa o aviso e `FLASH <tipo>` quando a barra
 *   de tarefas pisca no lugar dele. Nunca leva senha nem token: só textos que o próprio app já mostra.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { NotificationKind } from './notifications.js';

export const HIDDEN_WINDOW_ENV = 'ESCRITORIO_HIDDEN_WINDOW';
export const ACCEPTANCE_LOG_ENV = 'ESCRITORIO_ACCEPTANCE_LOG';

/** A janela nunca aparece: só com `ESCRITORIO_HIDDEN_WINDOW=1` (outro valor não vale). */
export function hiddenWindow(env: NodeJS.ProcessEnv): boolean {
  return env[HIDDEN_WINDOW_ENV] === '1';
}

/** Uma linha só, sem token (o da URL do escritório tem 64 hex) e de tamanho limitado. */
export function oneLine(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/([?&]token=)[^&#\s]*/gi, '$1<oculto>')
    .replace(/\b[0-9a-f]{64}\b/gi, '<oculto>')
    .trim()
    .slice(0, 500);
}

export interface AcceptanceLog {
  /** O aviso apareceu (evento `show`). */
  notified(kind: NotificationKind, detail: string): void;
  /** O Windows recusou o aviso (evento `failed`). */
  notifyFailed(kind: NotificationKind, error: string): void;
  /** A barra de tarefas piscou no lugar do aviso do Windows. */
  flashed(kind: NotificationKind): void;
  /** O resumo de ausência foi mostrado. */
  away(text: string): void;
}

/** O registro do aceite, ou null sem `ESCRITORIO_ACCEPTANCE_LOG` (ou com um caminho relativo). */
export function createAcceptanceLog(
  env: NodeJS.ProcessEnv,
  append: (file: string, data: string) => void = (file, data) => fs.appendFileSync(file, data, 'utf-8'),
): AcceptanceLog | null {
  const file = env[ACCEPTANCE_LOG_ENV];
  if (!file || !path.isAbsolute(file)) return null;
  const write = (line: string): void => {
    try {
      append(file, `${oneLine(line)}\n`);
    } catch {
      /* só diagnóstico do aceite: um disco com erro não muda o app */
    }
  };
  return {
    notified: (kind, detail) => write(`NOTIFY ${kind} ${detail}`),
    notifyFailed: (kind, error) => write(`NOTIFY_FAILED ${kind} ${error}`),
    flashed: (kind) => write(`FLASH ${kind}`),
    away: (text) => write(`AWAY ${text}`),
  };
}
