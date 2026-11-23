// O processo principal do app (bundle CJS em dist/main.cjs). Só a ligação com o Electron fica aqui: a ordem de
// subida está em boot.ts, a API da página em ipc.ts, os avisos em notifications.ts e as regras de navegação em
// navigation.ts, todos testados sem Electron.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  app, BrowserWindow, dialog, ipcMain, net, Notification, protocol, safeStorage, session, shell,
  type IpcMainEvent, type IpcMainInvokeEvent,
} from 'electron';
import type { Cipher } from '@escritorio-ia/connection';
import { listDirectories } from '../../../vendor/pixel-agents/server/src/directories.js';
import { IPC, type IpcResult } from '../shared/channels.js';
import { createAcceptanceLog, hiddenWindow } from './acceptance.js';
import { awayText, collectAway, watchAway } from './awaySummary.js';
import { boot, type BootParts, type Booted } from './boot.js';
import { createIpc, type Ipc } from './ipc.js';
import {
  allowFrameNavigation, allowWebPermission, isAllowedNavigation, officeResponseHeaders, originOf, routeNavigation,
  routeWindowOpen,
} from './navigation.js';
import { mimeFor, MUSIC_SCHEME, MyMusic, trackIdFromUrl, type MusicLibrary } from './myMusic.js';
import { createNotifier, deliverNotification, type NotificationKind, type NotificationText } from './notifications.js';
import { resolveAppPaths } from './paths.js';
import { startMenuShortcut } from './startMenu.js';
import { windowSizeOptions } from './windowOptions.js';

const WINDOW_TITLE = 'Escritório de IAs';
const APP_USER_MODEL_ID = 'br.escritorio-ia.app';
/** Verificação sem janela na tela: sobe tudo, carrega o escritório escondido, confere e sai. Não conecta a nada. */
const SMOKE = process.argv.includes('--smoke') || process.env.ESCRITORIO_SMOKE === '1';
/** Roteiro de aceite (tools/acceptance): a janela nunca aparece, mas o resto é o app normal (conexão automática inclusa). */
const HIDDEN = hiddenWindow(process.env);
/** Roteiro de aceite: uma linha por aviso mostrado e por resumo de ausência; null sem ESCRITORIO_ACCEPTANCE_LOG. */
const acceptanceLog = createAcceptanceLog(process.env);
const SMOKE_SETTLE_MS = 2_000;
const SMOKE_TIMEOUT_MS = 60_000;
const SMOKE_EXIT_GRACE_MS = 20_000;
/** Avisos guardados para o clique funcionar (um `Notification` coletado perde o evento). */
const MAX_LIVE_NOTIFICATIONS = 20;

let bootPromise: Promise<Booted> | null = null;
let ipc: Ipc | null = null;
let win: BrowserWindow | null = null;
let quitState: 'running' | 'stopping' | 'done' = 'running';
/** Para o resumo de ausência (o app está fechando). */
let stopAway: (() => void) | null = null;
let smokeExitCode = 0;
const liveNotifications = new Set<Notification>();

/** Nada de token em log: nem o da URL do escritório (64 hex) nem um `?token=` qualquer. */
function redact(text: string): string {
  return text.replace(/([?&]token=)[^&#\s]*/gi, '$1<oculto>').replace(/\b[0-9a-f]{64}\b/gi, '<oculto>');
}

function log(message: string, error?: unknown): void {
  const detail = error instanceof Error ? error.message : error === undefined ? '' : String(error);
  console.error(redact(`[escritorio] ${message}${detail ? `: ${detail}` : ''}`));
}

/** O launcher do portátil não repassa o stdout: com ESCRITORIO_SMOKE_FILE as linhas também vão para esse arquivo. */
function smokeLine(line: string): void {
  const text = `${redact(line)}\n`;
  process.stdout.write(text);
  const file = process.env.ESCRITORIO_SMOKE_FILE;
  if (file) {
    try { fs.appendFileSync(file, text); } catch { /* só diagnóstico */ }
  }
}

const electronCipher: Cipher = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (data) => safeStorage.decryptString(data),
};

// ── Janela ────────────────────────────────────────────────────────────

function sendToWindow(channel: string, ...args: unknown[]): void {
  if (!win || win.isDestroyed()) return;
  win.webContents.send(channel, ...args);
}

function focusWindow(): void {
  if (SMOKE || HIDDEN || !win || win.isDestroyed()) return; // a verificação e o aceite nunca mostram janela
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function openExternal(url: string): void {
  shell.openExternal(url).catch((error: unknown) => log('falha ao abrir o link no navegador', error));
}

function createWindow(officeOrigin: string): BrowserWindow {
  const window = new BrowserWindow({
    title: WINDOW_TITLE,
    ...windowSizeOptions(), // nunca estreita a ponto de virar a casca móvel do webview (sem gaveta de chat)
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#1e1e2e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  // O <title> do webview é "Pixel Agents": a janela mantém o nome do app.
  window.on('page-title-updated', (event) => event.preventDefault());
  window.webContents.on('will-navigate', (event) => {
    if (!routeNavigation(event.url, officeOrigin, openExternal)) event.preventDefault();
  });
  // Um frame interno (iframe) só navega dentro do escritório; a janela principal é do `will-navigate` acima.
  window.webContents.on('will-frame-navigate', (details) => {
    if (!allowFrameNavigation(details.url, details.isMainFrame, officeOrigin)) details.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({ url }) => routeWindowOpen(url, officeOrigin, openExternal));
  if (!SMOKE && !HIDDEN) window.once('ready-to-show', () => window.show());
  window.on('focus', () => window.flashFrame(false));
  window.on('closed', () => {
    if (win === window) win = null;
  });
  return window;
}

function showNotification(
  note: NotificationText, onClick: () => void, info: { kind: NotificationKind; detail: string },
): void {
  deliverNotification({
    supported: Notification.isSupported(),
    kind: info.kind,
    flash: flashTaskbar,
    toast: (onFailed) => {
      const notification = new Notification({ title: note.title, body: note.body });
      if (acceptanceLog) notification.on('show', () => acceptanceLog.notified(info.kind, info.detail));
      notification.on('failed', (_event, error) => {
        acceptanceLog?.notifyFailed(info.kind, error);
        onFailed();
      });
      liveNotifications.add(notification);
      if (liveNotifications.size > MAX_LIVE_NOTIFICATIONS) {
        const oldest = liveNotifications.values().next().value;
        if (oldest) liveNotifications.delete(oldest);
      }
      notification.on('click', () => {
        liveNotifications.delete(notification);
        onClick();
      });
      notification.show();
    },
  });
}

/** O Windows não mostrou o aviso (avisos desligados): a barra de tarefas pisca até a janela ganhar o foco. */
function flashTaskbar(kind: NotificationKind): void {
  acceptanceLog?.flashed(kind);
  if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
}

/** Cria o atalho do Menu Iniciar do app portátil, se não houver (nunca sobrescreve nem apaga). */
function ensureStartMenuShortcut(): void {
  const wanted = startMenuShortcut({
    isPackaged: app.isPackaged, platform: process.platform, smoke: SMOKE, hidden: HIDDEN, env: process.env,
    exists: (file) => fs.existsSync(file),
  });
  if (!wanted) return;
  try {
    const ok = shell.writeShortcutLink(wanted.path, 'create', {
      target: wanted.target, appUserModelId: APP_USER_MODEL_ID, description: WINDOW_TITLE,
    });
    if (!ok) log('não foi possível criar o atalho no Menu Iniciar');
  } catch (error) {
    log('falha ao criar o atalho no Menu Iniciar', error);
  }
}

/** Só a página do escritório, na janela do app, fala com o processo principal. */
function registerIpc(api: Ipc, officeOrigin: string): void {
  const fromOffice = (event: IpcMainEvent | IpcMainInvokeEvent): boolean => {
    const url = event.senderFrame?.url;
    return !!win && event.sender === win.webContents && typeof url === 'string'
      && isAllowedNavigation(url, officeOrigin);
  };
  const refused: IpcResult = { ok: false, error: { message: 'Origem não permitida.' } };
  for (const channel of api.invokeChannels) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => (fromOffice(event) ? api.handle(channel, args) : refused));
  }
  for (const channel of api.sendChannels) {
    ipcMain.on(channel, (event, ...args: unknown[]) => {
      if (fromOffice(event)) api.receive(channel, args);
    });
  }
}

/** Passo 7 da subida: API da página, avisos e a janela com o escritório. */
function createUi(parts: BootParts): void {
  const officeOrigin = originOf(parts.office.url);
  if (!officeOrigin) throw new Error('URL do escritório inválida.');

  // Antes de a página mostrar texto dos agentes (Plano 3 M7): CSP na origem do escritório e permissões da web
  // negadas (só a cópia para a área de transferência, pelo escritório; os avisos são do processo principal).
  const ses = session.defaultSession;
  ses.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = officeResponseHeaders(details.url, details.responseHeaders, officeOrigin);
    callback(responseHeaders ? { responseHeaders } : {});
  });
  ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(allowWebPermission(permission, details.requestingUrl, officeOrigin));
  });
  ses.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    allowWebPermission(permission, requestingOrigin, officeOrigin));

  // "Minhas músicas": a página toca `escritorio-music://track/<n>`; só um arquivo da última listagem é entregue.
  const music = new MyMusic({ settingsFile: path.join(parts.paths.appData, 'music.json') });
  ses.protocol.handle(MUSIC_SCHEME, (request) => serveTrack(music, request.url));
  const chooseMusicFolder = async (): Promise<MusicLibrary> => {
    const options = { title: 'Escolha a pasta das suas músicas', properties: ['openDirectory' as const] };
    const picked = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const folder = picked.canceled ? undefined : picked.filePaths[0];
    return folder ? music.setFolder(folder) : music.library();
  };

  const notify = createNotifier({
    show: showNotification,
    focusWindow,
    openChat: (officeAgentId) => sendToWindow(IPC.openChat, officeAgentId),
    officeIdOf: (key) => parts.bridge.officeIdOf(key),
    focusedKey: () => ipc?.focusedKey() ?? null,
    windowFocused: () => !!win && !win.isDestroyed() && win.isFocused(),
  });
  ipc = createIpc({
    hosts: parts.hosts,
    rooms: parts.rooms,
    bridge: parts.bridge,
    broadcast: (message) => parts.office.store.broadcast(message),
    directories: () => listDirectories([], parts.rooms.toDirectories()),
    send: sendToWindow,
    onAgentEvent: notify,
    music: { library: () => music.library(), chooseFolder: chooseMusicFolder },
    log,
  });
  registerIpc(ipc, officeOrigin);

  win = createWindow(officeOrigin);
  if (SMOKE) watchSmoke(win, officeOrigin);
  win.loadURL(parts.office.url).catch((error: unknown) => log('falha ao carregar o escritório', error));
}

/** Uma faixa de "Minhas músicas" (o arquivo é lido em fluxo); 404 para o que não for uma faixa listada. */
async function serveTrack(music: MyMusic, url: string): Promise<Response> {
  const id = trackIdFromUrl(url);
  const file = id === null ? null : music.fileFor(id);
  if (!file) return new Response('Faixa não encontrada.', { status: 404 });
  try {
    const res = await net.fetch(pathToFileURL(file).href);
    // no-store: o número de uma faixa muda a cada listagem.
    return new Response(res.body, { status: 200, headers: { 'content-type': mimeFor(file), 'cache-control': 'no-store' } });
  } catch (error) {
    log('falha ao ler uma faixa de Minhas músicas', error);
    return new Response('Faixa ilegível.', { status: 500 });
  }
}

// ── Verificação (--smoke) ─────────────────────────────────────────────

/** Confere, na página, que `window.escritorio` existe com a forma certa, que fala com o main e que não há Node. */
const PROBE = `(async () => {
  const problems = [];
  if (typeof require !== 'undefined' || typeof process !== 'undefined') problems.push('Node exposto na página');
  const api = window.escritorio;
  if (!api) return { problems: ['window.escritorio ausente'] };
  const shape = {
    hosts: ['list', 'connect', 'disconnect', 'onChange'],
    rooms: ['list', 'add', 'remove', 'listDirs', 'launch', 'listSessions', 'importSession', 'agentCounts'],
    chat: ['keyOf', 'summaryOf', 'request', 'subscribe', 'onAgentSummary', 'onResync', 'setFocused'],
    away: ['get', 'dismiss', 'onChange'],
    music: ['get', 'chooseFolder'],
  };
  for (const [group, names] of Object.entries(shape)) {
    for (const name of names) if (typeof (api[group] || {})[name] !== 'function') problems.push(group + '.' + name + ' ausente');
  }
  if (typeof api.onOpenChat !== 'function') problems.push('onOpenChat ausente');
  if ((await api.away.get()) !== null) problems.push('away.get sem conexão não é null');
  const rooms = await api.rooms.list();
  if (!Array.isArray(rooms)) problems.push('rooms.list não devolveu uma lista');
  const hosts = await api.hosts.list();
  if (!Array.isArray(hosts)) problems.push('hosts.list não devolveu uma lista');
  if ((await api.chat.keyOf(987654)) !== null) problems.push('chat.keyOf de agente inexistente não é null');
  if ((await api.chat.summaryOf({ hostAlias: 'x', agentId: 'y' })) !== null) problems.push('chat.summaryOf de agente inexistente não é null');
  let refused = false;
  try { await api.chat.request({ hostAlias: 'x', agentId: 'y' }, { type: 'agent.create' }); } catch { refused = true; }
  if (!refused) problems.push('chat.request aceitou um pedido malformado');
  api.chat.subscribe({ hostAlias: 'x', agentId: 'y' }, () => {})();
  api.chat.setFocused(null);
  // A CSP do app chega nas respostas do escritório (o mesmo onHeadersReceived da página).
  const head = await fetch(location.origin + '/', { method: 'HEAD', cache: 'no-store' });
  const csp = head.headers.get('content-security-policy') || '';
  if (!csp.includes("script-src 'self'") || !csp.includes("object-src 'none'")) problems.push('CSP ausente: ' + csp);
  const root = document.getElementById('root');
  return {
    problems,
    csp: csp !== '',
    rooms: Array.isArray(rooms) ? rooms.length : null,
    hosts: Array.isArray(hosts) ? hosts.length : null,
    rendered: root ? root.childElementCount : 0,
    canvas: document.querySelectorAll('canvas').length,
  };
})()`;

interface ProbeResult {
  problems: string[]; rooms?: number | null; hosts?: number | null; rendered?: number; canvas?: number; csp?: boolean;
}

function watchSmoke(window: BrowserWindow, officeOrigin: string): void {
  const consoleErrors: string[] = [];
  let finished = false;
  const finish = (line: string, code: number): void => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    for (const message of consoleErrors) smokeLine(`SMOKE_CONSOLE_ERROR ${message}`);
    smokeLine(line);
    smokeExitCode = code;
    setTimeout(() => {
      smokeLine('SMOKE_FAIL a saída demorou demais');
      app.exit(2);
    }, SMOKE_EXIT_GRACE_MS).unref();
    app.quit();
  };
  const timeout = setTimeout(() => finish('SMOKE_FAIL o escritório não carregou a tempo', 1), SMOKE_TIMEOUT_MS);

  const contents = window.webContents;
  contents.on('console-message', (details) => {
    if (details.level === 'error') consoleErrors.push(`${details.message} (${details.sourceId}:${details.lineNumber})`);
  });
  contents.on('preload-error', (_event, _preloadPath, error) => finish(`SMOKE_FAIL preload: ${error.message}`, 1));
  contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame) finish(`SMOKE_FAIL did-fail-load ${code} ${description}`, 1);
  });
  contents.on('render-process-gone', (_event, details) => finish(`SMOKE_FAIL renderer: ${details.reason}`, 1));
  contents.once('did-finish-load', () => {
    if (!isAllowedNavigation(contents.getURL(), officeOrigin)) {
      finish('SMOKE_FAIL a janela não está no escritório', 1);
      return;
    }
    setTimeout(() => {
      contents.executeJavaScript(PROBE, true).then(
        (result: ProbeResult) => {
          smokeLine(`SMOKE_HOSTS ${result.hosts ?? 0}`);
          smokeLine(`SMOKE_PROBE ${JSON.stringify({ ...result, title: window.getTitle(), visible: window.isVisible() })}`);
          const problems = [...result.problems];
          if (window.isVisible()) problems.push('a janela ficou visível');
          const blocked = consoleErrors.filter((message) => /Content Security Policy/i.test(message));
          if (blocked.length > 0) problems.push(`${blocked.length} violação(ões) de CSP no console`);
          if (problems.length > 0) finish(`SMOKE_FAIL ${problems.join('; ')}`, 1);
          else finish(`SMOKE_OK ${officeOrigin}/`, 0);
        },
        (error: unknown) => finish(`SMOKE_FAIL probe: ${error instanceof Error ? error.message : String(error)}`, 1),
      );
    }, SMOKE_SETTLE_MS);
  });
}

// ── Ciclo de vida ─────────────────────────────────────────────────────

/** Sair: desconecta os servidores (nenhum ssh.exe sobrevive) e fecha o escritório. Os agentes ficam no servidor. */
async function stop(): Promise<void> {
  stopAway?.();
  stopAway = null;
  const booted = bootPromise ? await bootPromise.catch(() => null) : null;
  // Com o app aberto, o usuário viu o que chegou de cada agente: o próximo resumo de ausência começa daqui.
  try {
    booted?.bridge.markAllSeen();
  } catch (error) {
    log('falha ao guardar o último evento visto', error);
  }
  ipc?.dispose();
  ipc = null;
  await booted?.shutdown();
}

function onBeforeQuit(event: Electron.Event): void {
  if (quitState === 'done') return;
  event.preventDefault();
  if (quitState === 'stopping') return;
  quitState = 'stopping';
  void stop()
    .catch((error: unknown) => log('falha ao encerrar', error))
    .finally(() => {
      quitState = 'done';
      if (SMOKE) app.exit(smokeExitCode);
      else app.quit();
    });
}

function fail(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  if (SMOKE) {
    smokeLine(`SMOKE_FAIL ${message}`);
    smokeExitCode = 1;
  } else {
    log('o app não pôde iniciar', error);
    dialog.showErrorBox(WINDOW_TITLE, `O app não pôde iniciar: ${message}`);
  }
  app.quit();
}

async function start(): Promise<void> {
  app.setAppUserModelId(APP_USER_MODEL_ID);
  ensureStartMenuShortcut();
  bootPromise = boot({
    env: process.env,
    homedir: os.homedir(),
    distDir: __dirname,
    smoke: SMOKE,
    cipher: electronCipher,
    nodeExe: process.execPath,
    runAsNode: true,
    onAgentLaunched: (_key, officeAgentId) => sendToWindow(IPC.openChat, officeAgentId),
    createUi,
    log,
  });
  const booted = await bootPromise;
  if (booted.autoConnected && quitState === 'running') {
    // Um aviso por abertura do app, dentro do escritório (Ruling P4-R4), depois que os servidores conectam.
    stopAway = watchAway({
      hosts: booted.hosts,
      autoConnected: booted.autoConnected,
      compute: async () => awayText(await collectAway(booted.bridge.awayCandidates(), log)),
      show: (text) => {
        ipc?.showAway(text);
        acceptanceLog?.away(text);
      },
      log,
    });
  }
}

function main(): void {
  // Com ELECTRON_RUN_AS_NODE=1 (herdado, por exemplo, de um terminal do VS Code) o Electron roda como Node e não
  // há `app`: avisar em vez de quebrar com um TypeError.
  if (!app) {
    console.error('[escritorio] O Electron está rodando como Node (ELECTRON_RUN_AS_NODE). '
      + 'Remova essa variável do ambiente e abra o app de novo.');
    process.exit(1);
  }

  // Os dados do Chromium (cache, a chave do safeStorage…) ficam junto dos do app, e no mesmo lugar no dev e no
  // pacote: sem isto seriam %APPDATA%\@escritorio-ia\app (dev) ou %APPDATA%\Escritorio de IAs (portátil).
  app.setPath('userData', path.join(resolveAppPaths(process.env, os.homedir()).appData, 'electron'));
  // Antes do `ready`: o esquema de "Minhas músicas" toca em fluxo (o <audio> da página lê aos pedaços).
  protocol.registerSchemesAsPrivileged([
    { scheme: MUSIC_SCHEME, privileges: { standard: true, secure: true, stream: true } },
  ]);

  if (!app.requestSingleInstanceLock()) {
    if (SMOKE) smokeLine('SMOKE_FAIL outra instância do app já está aberta');
    app.quit();
    return;
  }
  app.on('second-instance', () => focusWindow());
  app.on('before-quit', onBeforeQuit);
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(start).catch(fail);
}

main();
