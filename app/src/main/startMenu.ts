import * as path from 'node:path';

export const START_MENU_SHORTCUT_NAME = 'Escritorio de IAs.lnk';

/**
 * Decide se o app portátil cria o atalho no Menu Iniciar (o Windows só mostra avisos de um app com atalho que traga o
 * AppUserModelID). Devolve onde criar e para onde ele aponta, ou null: fora do app empacotado/portátil, no `--smoke`,
 * no aceite (janela escondida), fora do Windows, sem APPDATA ou se o atalho já existe (nunca é sobrescrito).
 */
export function startMenuShortcut(input: {
  isPackaged: boolean;
  platform: string;
  smoke: boolean;
  hidden: boolean;
  env: NodeJS.ProcessEnv;
  exists: (file: string) => boolean;
}): { path: string; target: string } | null {
  if (!input.isPackaged || input.smoke || input.hidden || input.platform !== 'win32') return null;
  const target = input.env.PORTABLE_EXECUTABLE_FILE;
  const appData = input.env.APPDATA;
  if (!target || !appData) return null;
  const file = path.win32.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', START_MENU_SHORTCUT_NAME);
  return input.exists(file) ? null : { path: file, target };
}
