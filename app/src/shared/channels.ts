/**
 * Os canais de IPC entre o `preload` (`window.escritorio`) e o processo principal. Sem dependências: entra nos
 * dois bundles.
 */
export const IPC = {
  // renderer → main, com resposta (ipcRenderer.invoke / ipcMain.handle)
  hostsList: 'hosts:list',
  hostsConnect: 'hosts:connect',
  hostsDisconnect: 'hosts:disconnect',
  roomsList: 'rooms:list',
  roomsAdd: 'rooms:add',
  roomsRemove: 'rooms:remove',
  roomsListDirs: 'rooms:listDirs',
  chatKeyOf: 'chat:keyOf',
  chatRequest: 'chat:request',
  /** O último resumo do agente visto pelo app (a gaveta de chat abre com ele). */
  chatSummaryOf: 'chat:summaryOf',
  // renderer → main, sem resposta (ipcRenderer.send / ipcMain.on)
  /** O preload acabou de carregar: uma página nova (ou recarregada) começa sem assinaturas nem chat em foco. */
  rendererReady: 'app:rendererReady',
  chatSubscribe: 'chat:subscribe',
  chatUnsubscribe: 'chat:unsubscribe',
  chatSetFocused: 'chat:setFocused',
  // main → renderer (webContents.send)
  hostsChanged: 'hosts:changed',
  chatEvent: 'chat:event',
  chatAgent: 'chat:agent',
  chatResync: 'chat:resync',
  openChat: 'app:openChat',
} as const;

/** A resposta de todo `invoke`: o erro chega à página com a mensagem original (pt-BR) e o código do serviço. */
export type IpcResult<T = unknown> =
  | { ok: true; value: T }
  | { ok: false; error: { message: string; code?: string } };
