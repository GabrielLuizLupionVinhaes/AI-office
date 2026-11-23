import * as path from 'node:path';

/** As pastas e arquivos do app no Windows (Global Constraints: pastas de dados do app). */
export interface AppPaths {
  /** `%APPDATA%\escritorio-ia` */
  appData: string;
  /** Dados do Pixel Agents (`PIXEL_AGENTS_HOME`): layout, personagens, configurações do escritório. */
  officeHome: string;
  hostsFile: string;
  roomsFile: string;
  agentsUiFile: string;
  passwordsFile: string;
  knownHostsFile: string;
  /** `%LOCALAPPDATA%\escritorio-ia\askpass` (auxiliar de senha do ssh.exe). */
  askpassDir: string;
  /** O `~/.ssh/config` real do usuário: o `HOME`/`USERPROFILE` do processo nunca é trocado. */
  sshConfigFile: string;
}

const APP_DIR = 'escritorio-ia';

/**
 * Monta os caminhos do app. Só lê `env` (nada é alterado). Sem `APPDATA`/`LOCALAPPDATA`, usa as pastas
 * padrão do Windows sob o home.
 */
export function resolveAppPaths(env: NodeJS.ProcessEnv, homedir: string): AppPaths {
  const roaming = env.APPDATA || path.join(homedir, 'AppData', 'Roaming');
  const local = env.LOCALAPPDATA || path.join(homedir, 'AppData', 'Local');
  const appData = path.join(roaming, APP_DIR);
  return {
    appData,
    officeHome: path.join(appData, 'office'),
    hostsFile: path.join(appData, 'hosts.json'),
    roomsFile: path.join(appData, 'rooms.json'),
    agentsUiFile: path.join(appData, 'agents-ui.json'),
    passwordsFile: path.join(appData, 'passwords.json'),
    knownHostsFile: path.join(appData, 'known_hosts'),
    askpassDir: path.join(local, APP_DIR, 'askpass'),
    sshConfigFile: path.join(homedir, '.ssh', 'config'),
  };
}
