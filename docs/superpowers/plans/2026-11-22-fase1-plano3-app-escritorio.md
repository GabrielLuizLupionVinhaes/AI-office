# Fase 1 · Plano 3 — App Electron e escritório: Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar o app desktop Windows "Escritório de IAs": uma janela Electron com o escritório do Pixel Agents (fork), em que as salas são servidor + pasta, os bonequinhos são agentes do serviço remoto (Planos 1 e 2), e clicar num bonequinho abre o painel lateral de chat (o conteúdo do chat é o Plano 4).

**Architecture:** O código do Pixel Agents entra no monorepo em `vendor/pixel-agents/` com patches pequenos e localizados:
- pasta de dados configurável;
- nenhum efeito no `~/.claude` local;
- uma "costura" para lançar e fechar agentes remotos;
- salas como diretórios.

O processo principal do Electron (`app/src/main/`) faz quatro coisas:
- sobe o servidor do escritório com `createHttpServer` (porta aleatória em `127.0.0.1`, token próprio);
- mantém uma `HostConnection` por servidor;
- traduz os eventos do serviço em mutações do `AgentStateStore` (a `RemoteBridge`);
- expõe ao renderer uma API estreita via `preload` (`window.escritorio`).

A janela carrega `http://127.0.0.1:<porta>/?token=<token>`. As peças novas de interface ficam em `vendor/pixel-agents/webview-ui/src/escritorio/`: barra de servidores, diálogo de senha, modal de sala e gaveta de chat.

**Tech Stack:** Electron 45.4.1, electron-builder 26.18.0, Node 24 (no Electron), TypeScript 5.9.3, esbuild 0.28.2, Vite 8 + React 19 + Tailwind 4 (os do Pixel Agents), vitest 4.1.12, `@escritorio-ia/connection`, `@escritorio-ia/protocol`, `@escritorio-ia/service` (para o pacote instalado nos servidores).

**Spec:** `docs/superpowers/specs/2026-11-22-escritorio-virtual-design.md` (§5.4, §5.5, §6 fluxos 1–3, 7, 9, 10; §7) e o mapa de integração `docs/superpowers/research/2026-11-22-pixel-agents-integracao.md` (caminhos e linhas citados abaixo vêm dele).

## Global Constraints

- **Nada no `~/.claude` do Windows é lido ou alterado** pelo app: sem hooks, sem barra de uso, sem varredura de `~/.claude/projects`. Os únicos agentes do escritório são os remotos.
- **Pastas de dados do app:**
  - `%APPDATA%\escritorio-ia\`: `office\` (dados do Pixel Agents, via `PIXEL_AGENTS_HOME`), `hosts.json`, `rooms.json`, `agents-ui.json`, `passwords.json`, `known_hosts`;
  - `%LOCALAPPDATA%\escritorio-ia\askpass\` (auxiliar de senha).
  - `HOME`/`USERPROFILE` do processo **não** são trocados.
- **Servidor do escritório:** escuta em `127.0.0.1`, porta 0, com um token de 32 bytes aleatórios em hex gerado a cada execução.
- **Janela Electron:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. Só o `preload` expõe `window.escritorio`; a navegação para fora de `http://127.0.0.1:<porta>` é bloqueada.
- **Salas:**
  - Uma sala é `{ roomId, hostAlias, path, name }`. No escritório ela aparece como `Directory { name, path: 'room://<roomId>', source: 'host' }`.
  - O rótulo dos agentes da sala é o `name` da sala (`directoryName`).
- **Novo agente:** modelo `default`, modo `default` (Manual), nome `<nome da sala> #<n>`.
- **Contexto máximo para a barra:** 1 000 000 tokens; 200 000 só para ids que contenham `haiku-4-5`.
- **Patches no `vendor/`:** pequenos, cada um marcado com o comentário `// escritorio-ia:` na linha alterada.
- **Créditos:** `vendor/pixel-agents/LICENSE` (MIT) é mantido e citado no README do app.
- **Textos de interface em pt-BR.**
- **Commits:** cada tarefa termina com commit no branch `fase1/app`.

## Review Focus

1. **O app nunca escreve no `~/.claude` local nem instala hooks** → depois de subir o escritório e abrir a janela, nada muda em `%USERPROFILE%\.claude`. Teste: Task 2, `does not touch ~/.claude on boot and handshake`.
2. **Reconexão ao serviço com agentes em andamento** → os bonequinhos voltam ao estado certo (trabalhando, esperando, terminou) sem duplicar personagens. Teste: Task 5, `replaying a welcome after reconnect does not duplicate agents`.
3. **Agente fechado pelo escritório** (dispensar) → o serviço recebe `agent.close` e o personagem some uma vez só. Teste: Task 5, `closing from the office closes the remote agent once`.
4. **Servidor offline** → os agentes daquela sala ficam visíveis, mas sem animação de trabalho, e o chat mostra que está offline. Teste: Task 5, `host offline marks its agents idle without removing them`.
5. **Página fora do escritório** (link externo no chat) → abre no navegador do sistema, nunca dentro da janela. Teste: Task 7, `blocks in-window navigation to other origins`.

## Estrutura de arquivos

```
vendor/pixel-agents/            cópia do Pixel Agents v1.6.0 (server/, core/, webview-ui/, LICENSE), com patches
app/
  package.json                  @escritorio-ia/app (electron, electron-builder, deps do servidor do escritório)
  scripts/build.mjs             esbuild do main/preload + vite do webview + cópia de assets + pacote do serviço
  electron-builder.yml          alvo portable win x64
  src/main/paths.ts             pastas do app
  src/main/officeServer.ts      sobe o servidor do escritório embutido
  src/main/rooms.ts             salas (rooms.json) → diretórios do escritório
  src/main/hosts.ts             HostManager (HostConnection por servidor)
  src/main/remoteBridge.ts      eventos do serviço → AgentStateStore (rótulos de ferramenta em packages/protocol/src/toolLabels.ts)
  src/main/ipc.ts               API do preload (salas, servidores, chat)
  src/main/notifications.ts     avisos do Windows
  src/main/main.ts              ciclo de vida, janela
  src/preload/preload.ts        window.escritorio
vendor/pixel-agents/webview-ui/src/escritorio/
  api.ts                        tipos de window.escritorio
  HostsBar.tsx, PasswordDialog.tsx, RoomModal.tsx, FolderBrowser.tsx, ChatDrawer.tsx
```

---

### Task 1: Trazer o Pixel Agents para `vendor/` e tornar a pasta de dados configurável

**Files:**
- Create: `vendor/pixel-agents/` — cópia de `server/`, `core/`, `webview-ui/`, `LICENSE`, `README.md`, `tsconfig.json` e `scripts/` do commit `4dd14d6` do repositório `pixel-agents-hq/pixel-agents`. Ficam de fora `adapters/`, `e2e/`, `.github/`, `.husky/`, `docs/` e o `package.json` raiz dele.
- Modify: `package.json` raiz (workspaces `vendor/pixel-agents/server`, `vendor/pixel-agents/webview-ui`)
- Modify: `vendor/pixel-agents/server/src/constants.ts` e os 10 usos de `PIXEL_AGENTS_DIR` listados no mapa §1
- Test: `vendor/pixel-agents/server/__tests__/pixelAgentsDir.test.ts`

**Interfaces:**
- Produces: `pixelAgentsDir(): string` em `server/src/constants.ts`, que devolve `process.env.PIXEL_AGENTS_HOME` se estiver definido, senão `path.join(os.homedir(), '.pixel-agents')`. Ela é chamada na hora do uso, nunca guardada em constante no carregamento do módulo.

- [ ] **Step 1: Copiar** — clonar raso o repositório em pasta temporária (`git clone --depth 1`), conferir que `git rev-parse --short HEAD` é `4dd14d6`, copiar as pastas listadas e acrescentar as dependências que o código do servidor usa em tempo de execução, se não estiverem nos `package.json` dos workspaces: `fastify`, `@fastify/cors`, `@fastify/static`, `@fastify/websocket` e `pngjs`, nas versões do `package.json` raiz dele. Por fim, `npm install`.
- [ ] **Step 2: Linha de base** — `npm test -w webview-ui` e `npm test -w pixel-agents`. Anotar no relatório quais testes falham **antes** de qualquer patch (falhas preexistentes).
- [ ] **Step 3: Teste** — `pixelAgentsDir.test.ts`:
  - `uses PIXEL_AGENTS_HOME when set`;
  - `falls back to ~/.pixel-agents`;
  - `layout persistence writes under PIXEL_AGENTS_HOME` — define a variável para uma pasta temporária, chama a função de gravação de layout de `layoutPersistence.ts` e confere o arquivo nessa pasta.
- [ ] **Step 4: Ver falhar**, trocar os 10 usos por `pixelAgentsDir()` (comentário `// escritorio-ia:`), **ver passar**; rodar de novo as duas suítes e conferir que nenhuma falha nova apareceu além da linha de base.
- [ ] **Step 5: Commit** — `git commit -m "chore(vendor): Pixel Agents v1.6.0 com pasta de dados configurável"`.

### Task 2: Desligar todo efeito no `~/.claude` local

**Files:**
- Modify: `vendor/pixel-agents/server/src/providers/index.ts` (lista de `hookProviders` vazia)
- Modify: `vendor/pixel-agents/server/src/clientMessageHandler.ts` (leituras do `claudeProvider` no `handleWebviewReady` e no `settingsSnapshot`, mapa §5)
- Modify: `vendor/pixel-agents/server/src/agentDiagnostics.ts` (guarda para `jsonlFile` vazio)
- Test: `vendor/pixel-agents/server/__tests__/noLocalClaude.test.ts`

**Interfaces:**
- Produces: o handshake do escritório (`webviewReady`) não envia `hooksConsentRequest`; `hooksStatus` sai com `installed: false` e nenhuma função lê `~/.claude`; `requestDiagnostics` de um agente sem `jsonlFile` responde sem erro.

- [ ] **Step 1: Testes**:
  - `does not touch ~/.claude on boot and handshake` (Review Focus 1):
    - define `HOME`/`USERPROFILE` **só no processo do teste** para uma pasta temporária com `.claude/settings.json` conhecido;
    - sobe `createHttpServer` com store/runtime mínimos;
    - conecta em `/ws?token=…` e envia `webviewReady`;
    - confere que o arquivo não mudou e que nenhuma mensagem `hooksConsentRequest` chegou.
  - `diagnostics of a headless agent without transcript does not throw`.
- [ ] **Step 2–4: falhar, aplicar os patches, passar**; rodar as suítes do vendor sem falhas novas.
- [ ] **Step 5: Commit** — `git commit -m "fix(vendor): escritório sem efeitos no ~/.claude local"`.

### Task 3: Costura para agentes remotos e salas como diretórios

**Files:**
- Modify: `vendor/pixel-agents/server/src/clientMessageHandler.ts` (`launchAgent` 177-201, `closeAgent` 254-271, `terminalAvailability` no handshake)
- Modify: `vendor/pixel-agents/server/src/directories.ts` (`buildDirectoryUnion` aceita diretórios extras)
- Modify: `vendor/pixel-agents/server/src/httpServer.ts` (`HttpServerOptions` ganha `remote?`)
- Test: `vendor/pixel-agents/server/__tests__/remoteSeam.test.ts`

**Interfaces:**
- Produces, em `server/src/types.ts`:

```ts
export interface RemoteLauncher {
  launch(directoryPath: string, palette: number | undefined): Promise<void>;
  close(officeAgentId: number): Promise<void>;
  listDirectories(): Directory[];   // salas como Directory { name, path: 'room://<id>', source: 'host' }
}
```

- `HttpServerOptions.remote?: RemoteLauncher`, repassado ao contexto do `clientMessageHandler`.

Regras (quando `remote` existe):
- **`launchAgent`:** chama `remote.launch(msg.directoryPath, msg.palette)` em vez de exigir `runtime && ptyManager`. Um erro vira a mensagem `directoryRejected` com o texto do erro.
- **`closeAgent`:** chama `remote.close(id)`. O agente sai do store só quando a `RemoteBridge` receber o fechamento (evita sumir e voltar).
- **Handshake:** manda `terminalAvailability { available: true }`.
- **Diretórios:** a lista inclui `remote.listDirectories()`, como diretórios do tipo `host`, sem depender de `showHostDirectories`.
- **Sem `remote`:** o comportamento original fica intacto.

- [ ] **Step 1: Testes** (servidor real em porta 0, `RemoteLauncher` falso):
  - `launchAgent calls the remote launcher with the room path and palette`;
  - `a failed launch is reported as directoryRejected`;
  - `closeAgent calls remote.close and keeps the agent until the bridge removes it`;
  - `handshake advertises terminals available and lists the rooms`;
  - `without remote the original launch path is used`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(vendor): costura para agentes remotos e salas"`.

### Task 4: Pacote do app e servidor do escritório embutido

**Files:**
- Create: `app/package.json` (`@escritorio-ia/app`, `"main": "dist/main.cjs"`; dependências `electron` `45.4.1` e `electron-builder` `26.18.0` como dev; workspaces internos `*`), `app/tsconfig.json`
- Create: `app/src/main/paths.ts`, `app/src/main/officeServer.ts`
- Modify: `package.json` raiz (workspace `app`; script `typecheck` acrescenta `tsc -p app`)
- Test: `app/test/officeServer.test.ts` (vitest em Node, sem Electron)

**Interfaces:**
- Produces:

```ts
// paths.ts
export interface AppPaths { appData: string; officeHome: string; hostsFile: string; roomsFile: string; agentsUiFile: string;
  passwordsFile: string; knownHostsFile: string; askpassDir: string; sshConfigFile: string }
export function resolveAppPaths(env: NodeJS.ProcessEnv, homedir: string): AppPaths;
// officeServer.ts
export interface OfficeServer { url: string; port: number; token: string; store: AgentStateStore; close(): Promise<void> }
export function startOfficeServer(opts: { paths: AppPaths; staticDir: string; distRoot: string; remote: RemoteLauncher }): Promise<OfficeServer>;
```

Regras:
- **`resolveAppPaths`:**
  - `appData` = `%APPDATA%\escritorio-ia` e `askpassDir` = `%LOCALAPPDATA%\escritorio-ia\askpass`;
  - `sshConfigFile` = `<homedir>\.ssh\config`.
- **`startOfficeServer`, nesta ordem:**
  1. define `process.env.PIXEL_AGENTS_HOME = paths.officeHome`;
  2. monta `buildAssetCache(distRoot, [])`, `AgentStateStore` + `FileStateAdapter({ namespace: 'standalone' })` e `AgentRuntime(store, <provider nulo>)`;
  3. chama `createHttpServer({ embedded: false, host: '127.0.0.1', port: 0, token, store, runtime, staticDir, assetCache, ptyManager: <TerminalSessions desabilitado>, remote })`;
  4. devolve a URL `http://127.0.0.1:<porta>/?token=<token>`.

  Não chama varreduras nem instalação de hooks.

- [ ] **Step 1: Testes** (`distRoot`/`staticDir` mínimos de fixture: `index.html` e `assets/` copiados do vendor):
  - `serves index.html on 127.0.0.1 with a 64-hex token`;
  - `accepts a websocket with the token and rejects without it`;
  - `writes office data only under PIXEL_AGENTS_HOME`;
  - `resolveAppPaths builds every path under APPDATA, LOCALAPPDATA and the home dir`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(app): servidor do escritório embutido"`.

### Task 5: `RemoteBridge` (serviço → escritório) e salas

**Files:**
- Create: `app/src/main/rooms.ts`, `app/src/main/remoteBridge.ts`
- Create: `packages/protocol/src/toolLabels.ts` (exportado pelo `index.ts` do protocolo, para ser usado também pelo chat do Plano 4)
- Test: `app/test/remoteBridge.test.ts`, `app/test/rooms.test.ts`, `packages/protocol/test/toolLabels.test.ts`

**Interfaces:**
- Consumes: `AgentStateStore`, `createAgentState`, `assignPaletteIfNeeded` (vendor); tipos do protocolo; `HostConnection`/`ServiceClient` (Plano 2)
- Produces:

```ts
// rooms.ts
export interface Room { roomId: string; hostAlias: string; path: string; name: string }
export class RoomStore {
  constructor(file: string);
  list(): Room[]; get(roomId: string): Room | undefined;
  add(input: { hostAlias: string; path: string; name: string }): Room;
  remove(roomId: string): void;
  findByHostPath(hostAlias: string, path: string): Room | undefined;
  toDirectories(): Directory[];
}
// packages/protocol/src/toolLabels.ts
export function describeTool(name: string, input: unknown): string; // ex.: Read → "Lendo auth.ts", Bash → "Rodando npm test"
// remoteBridge.ts
export interface AgentKey { hostAlias: string; agentId: string }
export class RemoteBridge {
  constructor(deps: { store: AgentStateStore; rooms: RoomStore; uiStateFile: string;
    clientFor(hostAlias: string): ServiceClient | null; onAgentLaunched?(key: AgentKey, officeId: number): void });
  attachHost(hostAlias: string, client: ServiceClient): void;  // aplica welcome + eventos; repetível a cada reconexão
  hostOffline(hostAlias: string): void;
  launch(directoryPath: string, palette: number | undefined): Promise<void>;  // RemoteLauncher.launch
  close(officeAgentId: number): Promise<void>;                               // RemoteLauncher.close
  keyOf(officeAgentId: number): AgentKey | null;
  officeIdOf(key: AgentKey): number | null;
}
```

Regras:
- **Mapeamento de agentes:** cada `AgentKey` tem um `officeId` numérico estável na execução.
  - `palette`/`seatId` ficam em `agents-ui.json`, com a chave `<host>/<agentId>`, para o personagem e o assento voltarem iguais.
  - Um agente remoto cuja `cwd` não tenha sala ganha uma sala automática (`name` = último segmento do caminho), conforme design §5.5.
- **Eventos do serviço → escritório** (mensagens do mapa §2):
  - `state working` → `agentStatus active`;
  - bloco `tool_use` em `assistant_message` → `agentToolStart` (`toolId` = id do bloco, `status` = `describeTool`, `toolName`);
  - `tool_result` → `agentToolDone`;
  - `request` `permission` → `agentToolPermission` (+ `permissionSent`);
  - `request` `question`/`plan` → `agentStatus waiting` com `awaitingInput: true`;
  - `request_resolved` → `agentToolPermissionClear` e `agentStatus active`;
  - `turn_end` → `agentToolsClear` + `agentStatus waiting` (`awaitingInput` ausente = terminou);
  - `context` → `agentContextUsage` (máximo das Global Constraints);
  - `state error` → `agentStatus waiting` com `awaitingInput: true`.
- **Fechamento:** `AgentSummary` com `state: 'closed'` ou ausente num novo `welcome` → `store.delete`.
- **Estado de replay:** os campos do `AgentState` usados no replay (`activeToolIds`, `turnActive`, `isWaiting`, `permissionSent`, `context*`) são mantidos (mapa §2).
- **`attachHost` repetido** (reconexão) reconcilia, sem duplicar: cria os que faltam, atualiza os existentes e remove os que sumiram.
- **`hostOffline`:** `agentToolsClear` + `agentStatus waiting` em todos os agentes do servidor; nada é removido.
- **`launch`:**
  1. `room://<id>` → sala;
  2. `agent.create` com o nome `<sala> #<n>`, modelo `default` e modo `default`;
  3. cria o personagem com a `palette` escolhida;
  4. chama `onAgentLaunched` (o app abre o chat).
- **`close`:** `agent.close` no serviço. O personagem sai quando chega a atualização `closed`.

- [ ] **Step 1: Testes** (store real do vendor; `ServiceClient` falso que emite `welcome`/eventos e registra requests):
  - `welcome creates one character per remote agent in its room`;
  - `tool_use and tool_result drive agentToolStart and agentToolDone`;
  - `permission requests raise and clear the permission bubble`;
  - `turn_end shows done; questions show waiting for input`;
  - `replaying a welcome after reconnect does not duplicate agents` (Review Focus 2);
  - `closing from the office closes the remote agent once` (Review Focus 3);
  - `host offline marks its agents idle without removing them` (Review Focus 4);
  - `launch creates the remote agent with the room cwd and default model and mode`;
  - `palette and seat survive a restart through agents-ui.json`;
  - `rooms.test.ts`: `add/list/remove persist`, `toDirectories uses room:// paths and source host`;
  - `toolLabels.test.ts`: um caso por ferramenta comum (Read, Write, Edit, Bash, Grep, Glob, WebFetch, Task) e um padrão para desconhecidas.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(app): ponte entre o serviço e o escritório"`.

### Task 6: `HostManager` (servidores, senhas, conexões)

**Files:**
- Create: `app/src/main/hosts.ts`
- Test: `app/test/hosts.test.ts`

**Interfaces:**
- Consumes: `listSshHosts`, `installAskpass`, `createSshExec`, `PasswordVault`, `HostConnection`, `buildServiceBundle` (Plano 2); `RemoteBridge`, `RoomStore` (Task 5)
- Produces:

```ts
export interface HostView { alias: string; hostName: string | null; user: string | null; status: HostStatus; inUse: boolean; rememberedPassword: boolean }
export class HostManager {
  constructor(deps: { paths: AppPaths; bridge: RemoteBridge; rooms: RoomStore; bundle: ServiceBundle; cipher: Cipher;
    nodeExe: string; runAsNode: boolean; createConnection?: (host: string) => HostConnection });
  list(): HostView[];                                 // hosts do ~/.ssh/config; inUse = tem sala
  connect(alias: string, password?: { value: string; remember: boolean }): Promise<void>;
  disconnect(alias: string): Promise<void>;
  autoConnect(): Promise<void>;                       // servidores com sala e senha lembrada (ou sem senha)
  clientFor(alias: string): ServiceClient | null;
  onChange(fn: (hosts: HostView[]) => void): () => void;
  shutdown(): Promise<void>;
}
```

Regras:
- **Askpass:** é instalado uma vez em `paths.askpassDir`, com `nodeExe` = `process.execPath` e `runAsNode: true` no Electron.
- **Cliente:** a cada cliente novo de uma `HostConnection` → `bridge.attachHost(alias, client)`; estado diferente de `connected` → `bridge.hostOffline(alias)`.
- **Mudanças de estado:** viram `onChange` (a interface mostra o estado e pede senha quando é `needs_password` ou `auth_required`).

- [ ] **Step 1: Testes** (`HostConnection` falso):
  - `lists ssh config hosts and marks the ones with rooms`;
  - `connect wires the client into the bridge and goes offline on drop`;
  - `autoConnect only connects hosts with rooms and a known password`;
  - `auth_required is exposed so the UI can ask again`;
  - `shutdown disconnects everything`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(app): gerente de servidores e conexões"`.

### Task 7: Shell Electron, `preload` e avisos do Windows

**Files:**
- Create: `app/src/main/ipc.ts`, `app/src/main/notifications.ts`, `app/src/main/main.ts`, `app/src/preload/preload.ts`
- Create: `app/scripts/build.mjs` (esbuild de `main.ts` → `dist/main.cjs` e de `preload.ts` → `dist/preload.cjs`, ambos CJS, com `electron` externo; `vite build` do `webview-ui` com `--outDir app/dist/office/webview`; cópia de `webview-ui/public/assets` → `app/dist/office/assets`; `buildServiceBundle` → `app/dist/service/`)
- Create: `vendor/pixel-agents/webview-ui/src/escritorio/api.ts`
- Test: `app/test/ipc.test.ts`, `app/test/notifications.test.ts`, `app/test/navigation.test.ts`

**Interfaces:**
- Produces — a API `window.escritorio` (mesmos tipos em `api.ts`):

```ts
export interface EscritorioApi {
  hosts: { list(): Promise<HostView[]>; connect(alias: string, password?: { value: string; remember: boolean }): Promise<void>;
           disconnect(alias: string): Promise<void>; onChange(fn: (hosts: HostView[]) => void): () => void };
  rooms: { list(): Promise<Room[]>; add(input: { hostAlias: string; path: string; name: string }): Promise<Room>;
           remove(roomId: string): Promise<void>; listDirs(hostAlias: string, path: string): Promise<DirListing> };
  chat: { keyOf(officeAgentId: number): Promise<AgentKey | null>;
          request<T = unknown>(key: AgentKey, request: ClientRequest): Promise<T>;   // repassa ao ServiceClient do servidor
          subscribe(key: AgentKey, fn: (e: EventEnvelope) => void): () => void;
          onAgentSummary(fn: (key: AgentKey, s: AgentSummary) => void): () => void;
          onResync(fn: (key: AgentKey) => void): () => void;                         // repassa o resync do ServiceClient
          setFocused(key: AgentKey | null): void };                                    // chat visível (para os avisos)
  onOpenChat(fn: (officeAgentId: number) => void): () => void;                         // aviso clicado / agente recém-lançado
}
```

Regras:
- **Janela:**
  - título `Escritório de IAs`, 1400×900, com as opções de segurança das Global Constraints;
  - `will-navigate` e `setWindowOpenHandler` bloqueiam outra origem, e um link `http(s)` externo abre com `shell.openExternal` (Review Focus 5);
  - instância única (`requestSingleInstanceLock`).
- **Avisos** (`Notification`):
  - um `request` de agente cujo chat não está em foco, ou com a janela sem foco → `<agente>: pede permissão para <ferramenta>` / `<agente>: fez uma pergunta` / `<agente>: quer aprovar um plano`;
  - `turn_end` sem erro → `<agente>: terminou`; com erro → `<agente>: parou com erro`;
  - clicar foca a janela e emite `onOpenChat`.
- **Saída do app:** `HostManager.shutdown()` e `officeServer.close()`. Os agentes continuam no servidor.

- [ ] **Step 1: Testes** (Node, sem abrir Electron: as funções puras e os handlers recebem dependências falsas):
  - `ipc routes chat requests to the host client and rejects unknown hosts`;
  - `subscribe forwards only the envelopes of that agent`;
  - `notifies requests and turn ends only when the chat is not focused`;
  - `blocks in-window navigation to other origins` — testa a função `isAllowedNavigation(url, officeOrigin)` e o `openExternal` para `https://…`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Build e abertura** — `node app/scripts/build.mjs && npx electron app` abre a janela com o escritório (o controlador confere visualmente; o implementador registra no relatório se a janela abriu e se o console não mostrou erros).
- [ ] **Step 6: Commit** — `git commit -m "feat(app): janela Electron, preload e avisos"`.

### Task 8: Interface — servidores, senha e salas

**Files:**
- Create: `vendor/pixel-agents/webview-ui/src/escritorio/HostsBar.tsx`, `PasswordDialog.tsx`, `RoomModal.tsx`, `FolderBrowser.tsx`
- Modify: `vendor/pixel-agents/webview-ui/src/App.tsx` (monta a `HostsBar`; o botão "+ Directory" do drawer abre o `RoomModal`)
- Test: `vendor/pixel-agents/webview-ui/test/escritorio/*.test.tsx` (seguir o ambiente de teste que o `webview-ui` já usa; se não houver DOM de teste, testar a lógica em funções puras e registrar isso)

Regras:
- **`HostsBar`** (topo, discreta): mostra um chip por servidor com sala ou conectado, com o estado em pt-BR:

  | Estado | Texto |
  |---|---|
  | `connected` | `conectado` |
  | `connecting`/`installing`/`tunneling` | `conectando…` |
  | `reconnecting` | `reconectando…` |
  | `needs_password`/`auth_required` | `precisa de senha` |
  | `host_key_changed` | `identidade do servidor mudou` |
  | `unsupported` | `servidor não suportado` |
  | `error` | `erro` |

  Clicar num chip que precisa de senha abre o `PasswordDialog`.
- **`PasswordDialog`:**
  - campo de senha, caixa `Lembrar neste PC (criptografada pelo Windows)` desmarcada por padrão, botões `Conectar` e `Cancelar`;
  - o campo é limpo ao fechar e a senha nunca vai para logs.
- **`RoomModal`:**
  - campos `Servidor` (lista do `~/.ssh/config`), `Pasta` (com `FolderBrowser`, que navega por `rooms.listDirs`, mostrando só pastas e um botão `Usar esta pasta`) e `Nome` (padrão: último segmento da pasta);
  - salvar chama `rooms.add`;
  - se o servidor não estiver conectado, conecta antes (pedindo senha se preciso).
- **Sem `window.escritorio`** (o webview rodando fora do app), esses componentes não aparecem e o comportamento original fica.

- [ ] **Step 1–4:** testes de lógica e componentes (chips por estado, diálogo de senha limpa ao fechar, `RoomModal` sugere o nome e chama `rooms.add`, `FolderBrowser` navega e volta ao pai); falhar → implementar → passar; `npm test -w webview-ui` sem falhas novas.
- [ ] **Step 5: Commit** — `git commit -m "feat(webview): servidores, senha e salas"`.

### Task 9: Gaveta de chat (casca) e clique no personagem

**Files:**
- Create: `vendor/pixel-agents/webview-ui/src/escritorio/ChatDrawer.tsx`
- Modify: `vendor/pixel-agents/webview-ui/src/App.tsx` (`handleClick` 381 e `handleCardSelect` 408 abrem o chat quando existe `window.escritorio`; a `ChatDrawer` entra como irmã flex do `TerminalDrawer`, linha 864)

Regras:
- **Abrir:** clicar num personagem ou cartão de agente remoto abre a `ChatDrawer` à direita, redimensionável como o `TerminalDrawer`. `onOpenChat` (aviso ou agente recém-lançado) também abre.
- **Casca deste plano:**
  - cabeçalho com nome do agente, sala (`servidor · pasta`) e estado;
  - um corpo com o texto `O chat completo chega no Plano 4.`;
  - botão de fechar.
- **Foco:** `chat.setFocused(key)` ao abrir; `null` ao fechar.
- **Estado do servidor:** se ele estiver offline, o cabeçalho mostra `servidor offline` (Review Focus 4).

- [ ] **Step 1–4:** testes (abre pelo clique, fecha, foco informado, offline no cabeçalho); falhar → implementar → passar.
- [ ] **Step 5: Commit** — `git commit -m "feat(webview): gaveta de chat e clique no personagem"`.

### Task 10: Empacotamento portátil

**Files:**
- Create: `app/electron-builder.yml`, `app/README.md` (como rodar e créditos do Pixel Agents, MIT)
- Modify: `app/package.json` (scripts `build`, `dev`, `dist`)

Regras:
- **Configuração:** alvo `portable` para `win` `x64`; `productName: Escritorio de IAs`; `appId: br.escritorio-ia.app`.
- **Conteúdo:** `dist/main.cjs`, `dist/preload.cjs`, `dist/office/**` e `dist/service/**`, mais as dependências de produção do servidor do escritório.
- **Fora do pacote:** `@lydell/node-pty` e `node-pty`.
- **Saída:** `release/`.

- [ ] **Step 1: Gerar** — `npm run dist -w @escritorio-ia/app`.
  Expected: `app/release/Escritorio de IAs <versão>.exe`.
- [ ] **Step 2: Abrir o executável** — a janela abre com o escritório e a barra de servidores lista os hosts do `~/.ssh/config`.
- [ ] **Step 3: Commit** — `git commit -m "build(app): executável portátil para Windows"`.
