# Pixel Agents v1.6.0 — pontos de integração para o app desktop

Leitura estática do código (MIT) em 2026-11-22, para o Plano 3 (app Electron + escritório). Caminhos relativos à raiz do repositório do Pixel Agents.

## 1. Subir o servidor do escritório embutido
- `server/src/cli.ts` `main()` monta tudo: `buildAssetCache(distRoot, externalDirs)` → `new AgentStateStore()` + `new FileStateAdapter({namespace:'standalone'})` → `new PixelAgentsServer()` → PTY → `new AgentRuntime(store, claudeProvider)` → `server.start()` → instala hooks, varre projetos.
- **Para embutir, não usar `main()` nem `PixelAgentsServer`** (que reaproveita servidores registrados em `~/.pixel-agents/servers/`). Chamar direto `createHttpServer(opts): Promise<{app, port}>` (`server/src/httpServer.ts:91`, `HttpServerOptions` 42-75: `embedded:false, host, port, token, store, runtime, staticDir, assetCache, ptyManager, allowedHosts…`). Qualquer string serve de token; não grava registry. Rotas: `/api/health`, `POST /api/hooks/:providerId`, `POST /api/usage/:id`, `/ws`, rotas de terminal.
- **Pasta de dados fixa** em `os.homedir()/.pixel-agents` (`constants.ts:198`), usada em 10 lugares (`configPersistence.ts:103`, `fileStateAdapter.ts:54`, `layoutPersistence.ts:9`, `serverToken.ts:36`, `server.ts:198/245`, `usageLimits.ts:42`, `conversations.ts:50`, `characterProfilesStore.ts:45`, `ptyHostProtocol.ts:92`). No fork: um helper `pixelAgentsDir()` lendo uma variável de ambiente nossa. **Não** trocar `HOME`/`USERPROFILE` no processo do Electron (a camada SSH precisa do `~/.ssh/config` real).

## 2. Agentes "headless" dirigidos de fora
- Não há API pública; o caminho é mutar o `AgentStateStore` e transmitir mensagens (`store.broadcast(msg)`, `agentStateStore.ts:138`).
- **Criar:** `id = store.nextAgentId.current++`; `createAgentState({ id, sessionId, projectDir, jsonlFile: '', isExternal: false, directoryName, providerId: 'remote', hooksOnly: true, palette? })` (`agentState.ts:18`); `assignPaletteIfNeeded(agent, store, {picked, directory})`; `store.set(id, agent)` → vira `agentCreated` (`httpServer.ts:264`, `agentMessages.ts:48`). O rótulo é `directoryName`; o personagem vem de `palette`/`repeat`.
- **Trabalhando:** `{type:'agentToolStart', id, toolId, status, toolName}`, `{type:'agentStatus', id, status:'active'}`, `{type:'agentToolDone', id, toolId}` (`hookEventHandler.ts:413-468`). `toolName` escolhe a animação (leitura × digitação; `readingTools` em `providerCapabilities`, `clientMessageHandler.ts:590`). Para reconexões, manter `activeToolIds/activeToolStatuses/activeToolNames`, `turnActive`, `isWaiting` no `AgentState` (`agentActivityResend.ts:14`).
- **Permissão:** `{type:'agentToolPermission', id}` + `agent.permissionSent = true`; limpar com `{type:'agentToolPermissionClear', id}`. O balão só sobrevive a reconexão se houver ferramenta ativa.
- **Esperando × terminou:** `{type:'agentToolsClear', id}` + `{type:'agentStatus', id, status:'waiting', awaitingInput}` (`true` = esperando resposta; ausente = terminou) + `agent.isWaiting = true; agent.turnActive = false` (espelha `markAgentWaiting`, `hookEventHandler.ts:735`).
- **Contexto:** `{type:'agentContextUsage', id, contextTokens, maxContextTokens}` + campos `contextTokens/maxContextTokens/contextReported` no agente.
- **Remover:** `runtime.closeAgent(id)` (`agentRuntime.ts:401`) ou `store.delete(id)` → `agentClosed`.
- **Caminhos que supõem arquivo local:** `seedContextUsage` (só via fileWatcher), `agentDiagnostics.ts:38` (`statSync(jsonlFile)` no `requestDiagnostics` — precisa de guarda), varreduras `startProjectScan/startExternalScanning/startStaleCheck` (só chamadas em `cli.ts`; não chamar). Timers de espera/permissão só nascem do parser de transcrições.

## 3. Pastas (salas) e áreas
- `Directory {name, path, source:'user'|'host', characters?, characterOrder?}` (`core/src/messages.ts:442`); persistido como `UserDirectory` em `config.json` (`configPersistence.ts:59`). `directories.ts`: `buildDirectoryUnion` (100), `listDirectories` (130), `saveUserDirectory` (139), `removeUserDirectory` (178), `directoryAt` (201), `handleDirectoryClientMessage` (236).
- Áreas: `config.standalone.areaMappings: Record<directoryName, areaLabel[]>`; enviado como `areaMappingsLoaded` no `webviewReady`; salvo por `saveAreaMappings` (`clientMessageHandler.ts:436`). Chave = `agent.directoryName`.
- **Lançar agente:** UI `useLaunchActions.ts:18` envia `{type:'launchAgent', directoryPath, palette}`; servidor `case 'launchAgent'` (`clientMessageHandler.ts:177-201`) — **ponto de interceptação** para chamar o serviço remoto. `closeAgent` (254-271) é o par para encerrar. Os controles de lançar só aparecem com `terminalAvailability{available:true}` (`useExtensionMessages.ts:369`, `BottomToolbar.tsx:63`; calculado em `handleWebviewReady` ~605).

## 4. Clique e painel lateral
- Clique no personagem: `OfficeCanvas` → `App.tsx:381 handleClick` (envia `focusAgent`, abre terminal se o agente estiver em `terminalAgentIds`, 395-398). Cartão: `handleCardSelect` (`App.tsx:408`).
- Terminal: `TerminalDrawer` é irmão flex à direita (`App.tsx:864`); `useTerminalDrawer` (240 linhas) controla aba e largura.
- **Painel de chat:** novo `ChatDrawer` como irmão flex do `TerminalDrawer` e desvio em `handleClick`/`handleCardSelect`. `useSlidePanel` dá a animação.
- Layout do `App.tsx` (792-): `div.w-full.h-full.relative.overflow-hidden.flex` com `ConversationSidebar` (opcional), `officeRegion`, `AgentCardBar`, `TerminalDrawer`, modais.
- Transporte: navegador → `WebSocketTransport("ws(s)://${location.host}/ws?token=…")`, token de `?token=` na URL (`transport/serverToken.ts:70-79`); checagem de Origin em `wsAuth.ts:97`; sem token = somente leitura.

## 5. Efeitos colaterais no `~/.claude` local e como desligar
- Hooks: `claudeProvider.installHooks` (`claudeHookInstaller.ts`, `claudeSettingsFile.ts:33`) chamado em `cli.ts:473`, `onSetHooksEnabled` e no fluxo de consentimento (`clientMessageHandler.ts:388/506/537`). Barra de uso: `usageBridge` via `setUsageBridgeEnabled`. Varreduras: `cli.ts:488-496`. Consentimento: `handleWebviewReady` → `hooksConsentRequest()` (`consentGate.ts:35`) → `useIntroTour`.
- **Desligar de forma robusta no fork:** esvaziar `hookProviders` (`server/src/providers/index.ts`) e as leituras de `claudeProvider` em `handleWebviewReady`/`settingsSnapshot` (`clientMessageHandler.ts:~590, 795`); não chamar `main()`.

## 6. Build e assets
- UI: `webview-ui/vite.config.ts` → `../dist/webview` (`base:'./'`; plugin gera `furniture-catalog.json`/`asset-index.json`). Servidor: esbuild (`esbuild.js:128-153`) → `dist/cli.js` CJS, externos `fastify`, `@fastify/*`, `node-pty`. Assets copiados para `dist/assets`.
- `createHttpServer` serve `staticDir` com `@fastify/static` e manda `index.html` para rotas desconhecidas. Assets chegam pelo `/ws` no `webviewReady` (`characterProfilesLoaded`, `characterSpritesLoaded`, `petSpritesLoaded`, `floorTilesLoaded`, `wallTilesLoaded`, `carpetTilesLoaded`, `furnitureAssetsLoaded`, `layoutLoaded`). `buildAssetCache` (`assetReload.ts:83`) lê PNGs com `pngjs`.
- Electron: `BrowserWindow.loadURL('http://127.0.0.1:<porta>/?token=<token>')`. Única dependência nativa é `@lydell/node-pty` (opcional; sem ela o terminal fica indisponível e nada mais quebra).

## 7. Tamanho das costuras (linhas)
`cli.ts` 549 · `httpServer.ts` 346 · `agentRuntime.ts` 624 · `agentStateStore.ts` 166 · `hookEventHandler.ts` 797 · `clientMessageHandler.ts` 863 · `agentActivityResend.ts` 94 · `contextUsage.ts` 238 · `directories.ts` 295 · `configPersistence.ts` 396 · `core/src/messages.ts` 716 · `webview-ui/src/App.tsx` 1030 · `useExtensionMessages.ts` 996 · `useTerminalDrawer.ts` 240 · `TerminalDrawer.tsx` 94 · `AgentCardBar.tsx` 68 · `BottomToolbar.tsx` 243. Não mexer: `fileWatcher.ts` 1600, `transcriptParser.ts` 731, `assetLoader.ts` 801.

**Estimativa do fork:** bootstrap próprio no Electron (~100 linhas, no lugar do `main()`), uma `RemoteAgentBridge` com as mutações da seção 2 (~150 linhas), edições em `clientMessageHandler.ts` (`launchAgent`, `closeAgent`, handshake) e o `ChatDrawer` + desvio do clique no `App.tsx`.
