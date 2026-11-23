// O preload da janela (sandbox: só `electron` e nada de Node). Expõe `window.escritorio`, exatamente a
// `EscritorioApi` de vendor/pixel-agents/webview-ui/src/escritorio/api.ts; cada chamada vira um canal de IPC, e o
// processo principal valida tudo o que chega (app/src/main/ipc.ts).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

import type {
  AgentKey, AgentSummary, ClientRequest, DirListing, EscritorioApi, EventEnvelope, HostView, MusicLibrary, Room,
  SessionSummary,
} from '../../../vendor/pixel-agents/webview-ui/src/escritorio/api.js';
import { IPC, type IpcResult } from '../shared/channels.js';

/** `invoke` com a resposta `{ ok, value | error }` do main: o erro chega com a mensagem original (pt-BR). */
async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, ...args)) as IpcResult<T> | undefined;
  if (result?.ok) return result.value;
  const error = new Error(result?.error.message ?? 'Falha na comunicação com o app.') as Error & { code?: string };
  // Melhor esforço: o contextBridge só garante a mensagem ao copiar o erro para a página.
  if (result?.error.code) error.code = result.error.code;
  throw error;
}

/** Um ouvinte de IPC por assinatura; a função devolvida o remove (uma vez só). */
function listen(channel: string, handler: (...args: unknown[]) => void): () => void {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]) => {
    try {
      handler(...args);
    } catch (error) {
      console.error(`[escritorio] erro num ouvinte de ${channel}`, error);
    }
  };
  ipcRenderer.on(channel, listener);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    ipcRenderer.removeListener(channel, listener);
  };
}

let nextSubscription = 0;

const api: EscritorioApi = {
  hosts: {
    list: () => invoke<HostView[]>(IPC.hostsList),
    connect: (alias, password) =>
      (password === undefined ? invoke<void>(IPC.hostsConnect, alias) : invoke<void>(IPC.hostsConnect, alias, password)),
    disconnect: (alias) => invoke<void>(IPC.hostsDisconnect, alias),
    onChange: (fn) => listen(IPC.hostsChanged, (hosts) => fn(hosts as HostView[])),
  },
  rooms: {
    list: () => invoke<Room[]>(IPC.roomsList),
    add: (input) => invoke<Room>(IPC.roomsAdd, input),
    remove: (roomId) => invoke<void>(IPC.roomsRemove, roomId),
    listDirs: (hostAlias, path) => invoke<DirListing>(IPC.roomsListDirs, hostAlias, path),
    launch: (roomId) => invoke<void>(IPC.roomsLaunch, roomId),
    listSessions: (roomId, offset, limit) =>
      invoke<{ sessions: SessionSummary[]; hasMore: boolean }>(IPC.roomsListSessions, roomId, offset, limit),
    importSession: (roomId, sessionId, fork) => invoke<void>(IPC.roomsImportSession, roomId, sessionId, fork),
    agentCounts: () => invoke<Record<string, number>>(IPC.roomsAgentCounts),
  },
  chat: {
    keyOf: (officeAgentId) => invoke<AgentKey | null>(IPC.chatKeyOf, officeAgentId),
    summaryOf: (key) => invoke<AgentSummary | null>(IPC.chatSummaryOf, key),
    request: <T = unknown>(key: AgentKey, request: ClientRequest) => invoke<T>(IPC.chatRequest, key, request),
    subscribe: (key, fn) => {
      const id = ++nextSubscription;
      const off = listen(IPC.chatEvent, (subId, envelope) => {
        if (subId === id) fn(envelope as EventEnvelope);
      });
      ipcRenderer.send(IPC.chatSubscribe, id, key);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        off();
        ipcRenderer.send(IPC.chatUnsubscribe, id);
      };
    },
    onAgentSummary: (fn) => listen(IPC.chatAgent, (key, summary) => fn(key as AgentKey, summary as AgentSummary)),
    onResync: (fn) => listen(IPC.chatResync, (key) => fn(key as AgentKey)),
    setFocused: (key) => {
      ipcRenderer.send(IPC.chatSetFocused, key ?? null);
    },
  },
  onOpenChat: (fn) => listen(IPC.openChat, (officeAgentId) => fn(officeAgentId as number)),
  away: {
    get: () => invoke<string | null>(IPC.awayGet),
    dismiss: () => {
      ipcRenderer.send(IPC.awayDismiss);
    },
    onChange: (fn) => listen(IPC.awayChanged, (text) => fn(typeof text === 'string' ? text : null)),
  },
  music: {
    get: () => invoke<MusicLibrary>(IPC.musicGet),
    chooseFolder: () => invoke<MusicLibrary>(IPC.musicChooseFolder),
  },
};

// Uma página nova (ou recarregada) começa do zero no main: sem assinaturas antigas nem chat em foco.
ipcRenderer.send(IPC.rendererReady);
contextBridge.exposeInMainWorld('escritorio', api);
