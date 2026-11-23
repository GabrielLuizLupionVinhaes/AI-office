# Fase 1 · Plano 1 — Protocolo e serviço do servidor: Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar o pacote `@escritorio-ia/protocol` (contrato app ↔ serviço) e o serviço `@escritorio-ia/service` que roda em cada servidor Linux, hospeda as conversas do Claude Code pelo Agent SDK e conversa com o app por WebSocket em `127.0.0.1`.

**Architecture:** Monorepo npm workspaces em TypeScript/ESM. O serviço tem camadas pequenas e testáveis: log de eventos em disco (`seq` por agente), normalizador das mensagens do SDK, broker de pedidos (permissão/pergunta/plano), `Agent` (uma sessão do SDK em entrada contínua, com sono por inatividade), `AgentManager` (registro persistido), consultas auxiliares (pastas, conversas antigas, informações do host) e o servidor WebSocket com token. O SDK entra por um adaptador injetável (`SdkAdapter`), então os testes usam um SDK falso e nunca gastam tokens. O build gera `dist/service.mjs` + `package.json` + lockfile para instalar no servidor com `npm ci`.

**Tech Stack:** Node 24, TypeScript 5.9.3, vitest 4.1.12, zod 4.6.7, ws 8.23.0 (+ @types/ws 8.18.2), esbuild 0.28.2, @types/node 24.19.2, `@anthropic-ai/claude-agent-sdk` 0.3.330.

**Spec:** `docs/superpowers/specs/2026-11-22-escritorio-virtual-design.md` (§5.1, §5.3, §5.5, §7, §9 Fase 1) e os achados do spike `docs/superpowers/spikes/2026-11-22-fase0-resultados.md` (seções 1, 4 e 5), que detalham o comportamento real do SDK.

## Global Constraints

- Versões exatas (sem `^`): typescript `5.9.3`, vitest `4.1.12`, zod `4.6.7`, ws `8.23.0`, @types/ws `8.18.2`, esbuild `0.28.2`, @types/node `24.19.2`, `@anthropic-ai/claude-agent-sdk` `0.3.330`.
- ESM em todos os pacotes (`"type": "module"`); TypeScript `strict`, `moduleResolution: "Bundler"`, `noEmit` (o build é feito pelo esbuild).
- O serviço escuta **só em `127.0.0.1`**; token de 32 bytes aleatórios em hex (64 caracteres); comparação do token por `timingSafeEqual` sobre os SHA-256 dos dois valores (nunca lança exceção); `hello` obrigatório em 5000 ms; `maxPayload` de 1 MiB; handler de `'error'` em todo socket.
- Arquivos do serviço, todos sob `ESCRITORIO_HOME` (padrão `~/.escritorio-ia`):
  - `service/server.json`: `{ pid, port, token, serviceVersion, protocolVersion, startedAt }`, gravado em arquivo temporário com modo `0600` e renomeado;
  - `service/state.json`: batimento a cada 10 000 ms, `{ pid, serviceVersion, activeTurns, agents, updatedAt }`;
  - `service/data/agents.json`: o registro dos agentes;
  - `service/data/agents/<agentId>/events.jsonl`: o log de eventos;
  - `service/logs/service.log`: o log do serviço.
- Toda `query()` usa: `systemPrompt: { type: 'preset', preset: 'claude_code' }`, `settingSources: ['user', 'project', 'local']`, `includePartialMessages: true`, `env: { ...process.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' }`, `cwd`, `model` e `permissionMode` explícitos, `canUseTool` ligado ao broker.
- `bypassPermissions` nunca é oferecido nem aceito quando o serviço roda como root (`process.getuid() === 0`).
- Valores fixos:
  - sono por inatividade: 1 800 000 ms;
  - importação de histórico: últimas 200 mensagens;
  - conteúdo de `tool_result`: no máximo 20 000 caracteres, com o sufixo `… (truncado)`;
  - `agent.history`: no máximo 500 eventos por página;
  - `sessions.list`: `limit` entre 1 e 100, sempre com `includeWorktrees: false`.
- Testes nunca chamam o SDK real nem a rede: usam o `FakeSdk` (Task 5). Checagens no servidor real só na Task 10, executada pelo controlador.
- Textos de aviso mostrados ao usuário em pt-BR.
- Cada tarefa termina com commit no branch `fase1/servico`.

## Review Focus

1. **Token com caracteres multibyte ou de tamanho errado** → o serviço responde `unauthorized` e fecha, sem cair. Teste: Task 8, `does not crash on a multibyte token`.
2. **Cliente reconectando no meio de um turno com cursor** → recebe exatamente os eventos que faltam, sem duplicar, inclusive o `request_resolved` de um pedido já respondido. Teste: Task 8, `replays missing events after a cursor, including request_resolved`.
3. **Parar com um pedido de permissão pendente** → o pedido vira `cancelled`, o agente volta a `idle` e nenhuma promessa fica pendurada. Teste: Task 5, `interrupt cancels a pending request`.
4. **Reinício do serviço com um agente trabalhando** → o agente volta `sleeping` com o aviso `service_restarted`, e o próximo envio retoma a mesma sessão. Teste: Task 7, `restore turns working agents into sleeping with a notice`.
5. **Linha truncada no fim do `events.jsonl` após uma queda** → o carregamento ignora a linha e a numeração continua. Teste: Task 2, `ignores a truncated trailing line`.

## Estrutura de arquivos

```
package.json                     raiz (workspaces: ["packages/*"]), scripts test/typecheck
tsconfig.base.json               opções comuns
vitest.config.ts                 include: packages/*/test/**/*.test.ts
packages/protocol/
  src/types.ts                   tipos do contrato (Task 1)
  src/schemas.ts                 validação zod das mensagens do cliente (Task 1)
  src/index.ts                   reexporta tudo + PROTOCOL_VERSION
packages/service/
  src/eventLog.ts                Task 2
  src/normalize.ts               Task 3
  src/requests.ts                Task 4
  src/sdk.ts, src/inputQueue.ts, src/agent.ts   Task 5
  src/sessions.ts, src/fsBrowse.ts, src/hostInfo.ts   Task 6
  src/agentStore.ts, src/agentManager.ts         Task 7
  src/dispatcher.ts, src/server.ts               Task 8
  src/files.ts, src/main.ts, scripts/build.mjs   Task 9
  test/helpers/sdkFixtures.ts, test/helpers/fakeSdk.ts   Tasks 3 e 5
tools/dev-service.mjs, tools/service-cli.mjs     Task 9 (ferramentas de desenvolvimento)
```

---

### Task 1: Monorepo e pacote de protocolo

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `vitest.config.ts`
- Create: `packages/protocol/package.json` (`"name": "@escritorio-ia/protocol"`, `"exports": { ".": "./src/index.ts" }`, dependência `zod` `4.6.7`), `packages/protocol/tsconfig.json`
- Create: `packages/protocol/src/types.ts`, `packages/protocol/src/schemas.ts`, `packages/protocol/src/index.ts`
- Test: `packages/protocol/test/schemas.test.ts`

**Interfaces:**
- Produces (`packages/protocol/src/types.ts`) — o contrato que todas as tarefas seguintes usam:

```ts
export const PROTOCOL_VERSION = 1;
export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'] as const;
export type PermissionModeId = (typeof PERMISSION_MODES)[number];
export type AgentState = 'idle' | 'working' | 'waiting' | 'sleeping' | 'error' | 'closed';
export type RequestKind = 'permission' | 'question' | 'plan';

export interface PendingRequest {
  requestId: string; kind: RequestKind; toolName: string; toolUseId: string | null;
  displayName: string | null; description: string | null; input: Record<string, unknown>; canPersist: boolean;
}
export type AssistantBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown };
export type NoticeCode = 'api_retry' | 'interrupted' | 'compacted' | 'history_imported' | 'process_error' | 'service_restarted';
export type AgentEvent =
  | { type: 'state'; state: AgentState }
  | { type: 'session'; sessionId: string }
  | { type: 'user_message'; text: string; source: 'app' | 'history' }
  | { type: 'assistant_delta'; messageId: string; text: string }
  | { type: 'assistant_message'; messageId: string; model: string; blocks: AssistantBlock[]; source: 'live' | 'history' }
  | { type: 'tool_result'; toolUseId: string; isError: boolean; content: string }
  | { type: 'request'; request: PendingRequest }
  | { type: 'request_resolved'; requestId: string; outcome: 'allowed' | 'denied' | 'answered' | 'cancelled' }
  | { type: 'turn_end'; subtype: string; isError: boolean; durationMs: number; costUsd: number | null; resultText: string | null }
  | { type: 'context'; usedTokens: number }
  | { type: 'settings'; model: string; permissionMode: PermissionModeId }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; code: NoticeCode; message: string };
export interface EventEnvelope { agentId: string; seq: number; at: number; event: AgentEvent }

export interface AgentSummary {
  agentId: string; name: string; cwd: string; sessionId: string | null; model: string; permissionMode: PermissionModeId;
  state: AgentState; pending: PendingRequest[]; createdAt: string; lastActivityAt: string; lastSeq: number;
}
export type Decision =
  | { kind: 'allow'; scope: 'once' | 'session' | 'project' }
  | { kind: 'deny'; message: string }
  | { kind: 'answer'; answers: Record<string, string> }
  | { kind: 'approve_plan'; mode: 'default' | 'acceptEdits' }
  | { kind: 'reject_plan'; message: string };

export interface ModelOption { value: string; displayName: string; supportsAutoMode: boolean }
export interface HostInfo {
  hostname: string; user: string; isRoot: boolean; serviceVersion: string; protocolVersion: number;
  sdkVersion: string; claudeCodeVersion: string | null; subscriptionType: string | null;
  models: ModelOption[]; permissionModes: PermissionModeId[];
}
export interface DirListing { path: string; parent: string | null; dirs: { name: string; path: string }[] }
export interface SessionSummary { sessionId: string; title: string; lastModified: number; fileSize: number | null; gitBranch: string | null }

export type ClientRequest =
  | { type: 'host.info' }
  | { type: 'fs.listDirs'; path: string }
  | { type: 'sessions.list'; dir: string; offset: number; limit: number }
  | { type: 'agent.list' }
  | { type: 'agent.create'; name: string; cwd: string; model: string; permissionMode: PermissionModeId; resume?: { sessionId: string; fork: boolean } }
  | { type: 'agent.send'; agentId: string; text: string }
  | { type: 'agent.interrupt'; agentId: string }
  | { type: 'agent.setModel'; agentId: string; model: string }
  | { type: 'agent.setMode'; agentId: string; mode: PermissionModeId }
  | { type: 'agent.respond'; agentId: string; requestId: string; decision: Decision }
  | { type: 'agent.history'; agentId: string; beforeSeq: number | null; limit: number }
  | { type: 'agent.close'; agentId: string };
export type ErrorCode = 'unauthorized' | 'protocol_mismatch' | 'bad_request' | 'not_found' | 'invalid_state' | 'internal';
export type ClientMessage =
  | { type: 'hello'; token: string; protocolVersion: number; cursors: Record<string, number> }
  | { type: 'request'; id: string; request: ClientRequest };
export type ServiceMessage =
  | { type: 'welcome'; protocolVersion: number; serviceVersion: string; agents: AgentSummary[] }
  | { type: 'response'; id: string; ok: true; result: unknown }
  | { type: 'response'; id: string; ok: false; error: { code: ErrorCode; message: string } }
  | { type: 'event'; envelope: EventEnvelope }
  | { type: 'agent_updated'; agent: AgentSummary }
  | { type: 'error'; code: ErrorCode; message: string };
```

- Produces (`schemas.ts`): `parseClientMessage(raw: unknown): { ok: true; value: ClientMessage } | { ok: false; error: string }`.

- [ ] **Step 1: Criar a raiz do monorepo**

Run: `git switch -c fase1/servico`, criar `package.json` raiz (`"private": true`, `"type": "module"`, `"workspaces": ["packages/*"]`, scripts `"test": "vitest run"` e `"typecheck": "tsc -p packages/protocol && tsc -p packages/service"`, devDependencies `typescript`, `vitest`, `@types/node`, `esbuild` nas versões das Global Constraints), `tsconfig.base.json` (`strict`, `target` `ES2023`, `module` `ESNext`, `moduleResolution` `Bundler`, `noEmit`, `skipLibCheck`, `types: ["node"]`) e `vitest.config.ts` (`test.include: ['packages/*/test/**/*.test.ts']`, `environment: 'node'`); depois `npm install`.
Expected: `npx vitest --version` → `vitest/4.1.12`.

- [ ] **Step 2: Escrever os testes do esquema**

`packages/protocol/test/schemas.test.ts`:
- `accepts a valid hello` — `{ type: 'hello', token: 'a'.repeat(64), protocolVersion: 1, cursors: { x: 3 } }` → `ok: true`;
- `rejects a hello without token` → `ok: false`;
- `accepts every decision kind in agent.respond` — os 7 formatos de `Decision` (allow once/session/project, deny, answer, approve_plan, reject_plan) → todos `ok: true`;
- `rejects an unknown request type` — `{ type: 'request', id: '1', request: { type: 'agent.explode' } }` → `ok: false`;
- `rejects agent.send with empty text` → `ok: false`;
- `bounds sessions.list limit to 1..100` — `limit: 0` e `limit: 101` → `ok: false`; `limit: 100` → `ok: true`;
- `rejects history limit above 500` → `ok: false`.

- [ ] **Step 3: Rodar e ver falhar**

Run: `npx vitest run packages/protocol`
Expected: FAIL — `parseClientMessage` não existe.

- [ ] **Step 4: Implementar `types.ts`, `schemas.ts` e `index.ts`**

`schemas.ts` usa zod com `z.discriminatedUnion` para mensagens e requests; strings não vazias onde fizer sentido; `index.ts` reexporta tudo.

- [ ] **Step 5: Rodar e ver passar; checar tipos**

Run: `npx vitest run packages/protocol && npx tsc -p packages/protocol`
Expected: PASS e `tsc` sem erros.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.base.json vitest.config.ts packages/protocol
git commit -m "feat(protocol): contrato app-serviço com validação"
```

### Task 2: Log de eventos em disco

**Files:**
- Create: `packages/service/package.json` (`"name": "@escritorio-ia/service"`, `"type": "module"`, dependências exatas `@anthropic-ai/claude-agent-sdk`, `ws`, `@escritorio-ia/protocol: "*"`; dev `@types/ws`), `packages/service/tsconfig.json`
- Create: `packages/service/src/eventLog.ts`
- Test: `packages/service/test/eventLog.test.ts`

**Interfaces:**
- Consumes: `AgentEvent`, `EventEnvelope` (Task 1)
- Produces:

```ts
export class EventLog {
  constructor(agentId: string, dir: string); // dir = <dataDir>/agents/<agentId>; file = dir/events.jsonl
  load(): void;                               // lê o arquivo se existir
  get lastSeq(): number;
  append(event: AgentEvent, at?: number): EventEnvelope; // seq = lastSeq + 1; grava uma linha JSON (appendFileSync)
  since(seq: number): EventEnvelope[];        // seq > valor, em ordem
  history(beforeSeq: number | null, limit: number): { events: EventEnvelope[]; hasMore: boolean }; // sem assistant_delta, do mais novo para trás, devolvido em ordem crescente
}
```

- [ ] **Step 1: Escrever os testes**

Com diretório temporário (`fs.mkdtempSync`):
- `assigns seq from 1 and writes one JSON line per event`;
- `since returns only later events in order`;
- `load continues numbering after a restart` — novo `EventLog` no mesmo diretório, `load()`, `append` → `seq` = anterior + 1;
- `history skips assistant_delta and pages backwards` — 5 eventos com 2 deltas, `history(null, 2)` → os 2 últimos não-delta e `hasMore: true`;
- `ignores a truncated trailing line` — anexar `{"agentId":` sem fechar ao arquivo, `load()` → `lastSeq` igual ao último evento válido e o próximo `append` usa `lastSeq + 1`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run packages/service/test/eventLog.test.ts`
Expected: FAIL — `EventLog` não existe.

- [ ] **Step 3: Implementar `EventLog`**

Mantém os envelopes em memória (array) e grava com `appendFileSync`; `load()` faz `JSON.parse` linha a linha e descarta linhas inválidas.

- [ ] **Step 4: Rodar e ver passar**

Run: `npx vitest run packages/service/test/eventLog.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/service package-lock.json
git commit -m "feat(service): log de eventos por agente com seq e retomada"
```

### Task 3: Normalizador das mensagens do SDK

**Files:**
- Create: `packages/service/test/helpers/sdkFixtures.ts`
- Create: `packages/service/src/normalize.ts`
- Test: `packages/service/test/normalize.test.ts`

**Interfaces:**
- Consumes: tipos de mensagem do SDK (`SDKMessage` de `@anthropic-ai/claude-agent-sdk`), `AgentEvent` (Task 1)
- Produces:
  - `normalizeSdkMessage(msg: SDKMessage): AgentEvent[]`
  - `toolResultText(content: unknown, maxChars?: number): string` (padrão 20 000)
  - `cleanUserText(text: string): string`
  - fixtures (`sdkFixtures.ts`), usadas também pelo `FakeSdk` da Task 5:
    - `sdkInit(sessionId: string)`
    - `sdkStateChanged(state: 'running' | 'idle' | 'requires_action')`
    - `sdkTextDelta(apiMessageId: string, text: string, parentToolUseId?: string)`
    - `sdkAssistant(id: string, model: string, content: unknown[], usage?: object)`
    - `sdkToolResult(toolUseId: string, content: unknown, isError?: boolean)`
    - `sdkResult(subtype: 'success' | 'error_during_execution', result?: string)`
    - `sdkApiRetry()`

Regras (formatos observados no spike, ver `resultados.md` §1):
- `system/init` → `{ type: 'session', sessionId }`.
- `system/session_state_changed` com `state: 'running'` → `{ type: 'state', state: 'working' }`; `idle` e `requires_action` → nada (o `Agent` e o broker cuidam).
- `system/api_retry` → aviso `warn`, código `api_retry`, mensagem `A API pediu uma nova tentativa; continuando…`.
- `system/compact_boundary` → aviso `info`, código `compacted`, mensagem `A conversa foi resumida para liberar contexto.`.
- `stream_event` com `event.type === 'content_block_delta'` e `event.delta.type === 'text_delta'`, e `parent_tool_use_id === null` → `{ type: 'assistant_delta', messageId: api_message_id, text }`. Mensagens de subagentes (`parent_tool_use_id` preenchido) são ignoradas no protótipo.
- `assistant` sem `parent_tool_use_id` → um evento `assistant_message` (`messageId: message.id`, `model: message.model`, blocos `text`, `thinking` não vazio e `tool_use`; `source: 'live'`) e, se houver `message.usage`, um evento `context` com `usedTokens = input_tokens + cache_creation_input_tokens + cache_read_input_tokens + output_tokens`.
- `user` com blocos `tool_result` → um `tool_result` por bloco (`content` via `toolResultText`).
- `result` → `turn_end` (`subtype`, `isError: is_error`, `durationMs: duration_ms`, `costUsd: total_cost_usd ?? null`, `resultText`: o `result` se for string, senão `null`).
- Qualquer outra mensagem → `[]`.
- `toolResultText`: string fica igual; array junta os blocos de texto com `\n` e troca imagens por `[imagem]`; acima do limite corta e acrescenta `… (truncado)`.
- `cleanUserText`: troca `<ide_opened_file>…opened the file <caminho>…</ide_opened_file>` por `[IDE: arquivo aberto <caminho>]` e qualquer outro bloco `<ide_[a-z_]+>…</ide_…>` por `[contexto da IDE]`.

- [ ] **Step 1: Escrever as fixtures e os testes**

`normalize.test.ts`:
- `maps init to a session event`;
- `maps text deltas with the api message id`;
- `ignores subagent deltas`;
- `maps an assistant message and its context usage` — conteúdo `[text, thinking vazio, tool_use]` e usage `{2, 10, 20, 5}` → blocos `[text, tool_use]` e `usedTokens: 37`;
- `maps tool results and truncates long content` — conteúdo de 25 000 caracteres → termina com `… (truncado)` e tem no máximo 20 000 + o tamanho do sufixo;
- `maps result success and interrupt` — `error_during_execution` → `isError: true`;
- `maps running to working and ignores idle and requires_action`;
- `cleanUserText labels IDE tags` — `<ide_opened_file>The user opened the file /root/a.ts in the IDE.</ide_opened_file> corrige` → `[IDE: arquivo aberto /root/a.ts] corrige`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run packages/service/test/normalize.test.ts`
Expected: FAIL — módulo inexistente.

- [ ] **Step 3: Implementar `normalize.ts`**

- [ ] **Step 4: Rodar e ver passar**

Run: `npx vitest run packages/service/test/normalize.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/service
git commit -m "feat(service): normalizador das mensagens do SDK"
```

### Task 4: Broker de pedidos (permissão, pergunta, plano)

**Files:**
- Create: `packages/service/src/requests.ts`
- Test: `packages/service/test/requests.test.ts`

**Interfaces:**
- Consumes: `AgentEvent`, `Decision`, `PendingRequest`, `PermissionModeId` (Task 1)
- Produces:

```ts
export type PermissionResultLike =
  | { behavior: 'allow'; updatedInput: Record<string, unknown>; updatedPermissions?: unknown[] }
  | { behavior: 'deny'; message: string };
export interface AskOptions {
  signal: AbortSignal; suggestions?: Array<Record<string, unknown>>;
  displayName?: string; description?: string; toolUseID?: string; requestId?: string;
}
export class RequestBroker {
  constructor(emit: (event: AgentEvent) => void);
  ask(toolName: string, input: Record<string, unknown>, options: AskOptions): Promise<PermissionResultLike>;
  respond(requestId: string, decision: Decision):
    | { ok: true; followUpMode: PermissionModeId | null }
    | { ok: false; error: 'not_found' | 'invalid_decision' };
  pending(): PendingRequest[];
  cancelAll(): void; // resolve tudo como deny 'Cancelado' e emite request_resolved cancelled
}
```

Regras (comprovadas no spike, `resultados.md` §1 e §4.4):
- `kind`: `AskUserQuestion` → `question`; `ExitPlanMode` → `plan`; o resto → `permission`.
- `requestId = options.requestId ?? randomUUID()`; `canPersist = (suggestions?.length ?? 0) > 0`.
- `ask` emite `{ type: 'request', request }` e espera, sem tempo limite.
- Decisões:
  - `allow`/`once` → `{ behavior: 'allow', updatedInput: input }`;
  - `allow`/`session` → idem + `updatedPermissions` = sugestões com `destination: 'session'`;
  - `allow`/`project` → idem + `updatedPermissions` = sugestões originais;
  - `deny` → `{ behavior: 'deny', message }`;
  - `answer` (só para `question`) → `allow` com `updatedInput = { ...input, answers }`;
  - `approve_plan` (só para `plan`) → `allow`, com `followUpMode = decision.mode`;
  - `reject_plan` (só para `plan`) → `deny` com a mensagem.
  - Uma decisão que não combina com o `kind` → `invalid_decision`.
- Toda resolução emite `{ type: 'request_resolved', requestId, outcome }`, com `outcome` = `allowed`, `denied`, `answered` ou `cancelled`.
- `signal` abortado → resolve `{ behavior: 'deny', message: 'Cancelado' }` e emite `cancelled`.

- [ ] **Step 1: Escrever os testes**

- `classifies requests by tool name`;
- `allow once returns the input without updatedPermissions`;
- `allow session rewrites suggestion destinations`;
- `allow project keeps the original suggestions`;
- `deny returns the message`;
- `answer merges answers for questions only` — em `permission` → `invalid_decision`;
- `approve_plan allows and reports the follow-up mode`;
- `abort cancels the request and emits cancelled`;
- `respond to an unknown id returns not_found`;
- `pending lists unresolved requests only`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run packages/service/test/requests.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `RequestBroker`**

- [ ] **Step 4: Rodar e ver passar**

Run: `npx vitest run packages/service/test/requests.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/service
git commit -m "feat(service): broker de permissões, perguntas e planos"
```

### Task 5: SDK falso e o `Agent`

**Files:**
- Create: `packages/service/src/errors.ts` (`export class ServiceError extends Error { constructor(public code: ErrorCode, message: string) }`)
- Create: `packages/service/src/sdk.ts`, `packages/service/src/inputQueue.ts`, `packages/service/src/agent.ts`
- Create: `packages/service/test/helpers/fakeSdk.ts`
- Test: `packages/service/test/agent.test.ts`

**Interfaces:**
- Consumes: `EventLog` (Task 2), `normalizeSdkMessage` + fixtures (Task 3), `RequestBroker` (Task 4)
- Produces:

```ts
// sdk.ts
export interface SdkAdapter {
  query(params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query;
  listSessions(options: ListSessionsOptions): Promise<SDKSessionInfo[]>;
  getSessionMessages(sessionId: string, options: GetSessionMessagesOptions): Promise<SessionMessage[]>;
}
export const realSdk: SdkAdapter;           // liga às funções do pacote do SDK
export const SDK_PRESET: Pick<Options, 'systemPrompt' | 'settingSources'>;

// inputQueue.ts
export function createInputQueue(): { push(text: string): void; end(): void; iterable: AsyncIterable<SDKUserMessage> };

// agent.ts
export interface AgentRecord {
  agentId: string; name: string; cwd: string; sessionId: string | null; model: string;
  permissionMode: PermissionModeId; createdAt: string; lastActivityAt: string;
  resumeFrom: { sessionId: string; fork: boolean } | null; closed: boolean;
}
export class Agent {
  constructor(deps: { record: AgentRecord; log: EventLog; sdk: SdkAdapter; idleTimeoutMs: number;
                      onChange: (agent: Agent) => void; isRoot: boolean });
  readonly record: AgentRecord;
  get summary(): AgentSummary;
  get activeTurn(): boolean;
  send(text: string): void;
  interrupt(): Promise<void>;
  setModel(model: string): Promise<void>;
  setMode(mode: PermissionModeId): Promise<void>;          // ServiceError('bad_request') para bypassPermissions se isRoot
  respond(requestId: string, decision: Decision): { ok: true } | { ok: false; error: string };
  sleep(): void;                                            // encerra o processo, estado sleeping
  close(): Promise<void>;                                   // encerra e marca closed
}

// test/helpers/fakeSdk.ts
export function createFakeSdk(): {
  sdk: SdkAdapter;
  queries: FakeQuery[];                       // uma por chamada a query()
  onTurn(handler: (turn: FakeTurn) => Promise<void>): void; // roteiro de cada mensagem do usuário
  sessions: SDKSessionInfo[];                 // devolvidas por listSessions
  history: Map<string, SessionMessage[]>;     // devolvidas por getSessionMessages
};
export interface FakeTurn {
  text: string; query: FakeQuery;
  emit(msg: SDKMessage): void;
  ask(toolName: string, input: Record<string, unknown>, extra?: Partial<AskOptions>): Promise<unknown>; // chama o canUseTool das opções
  waitForInterrupt(): Promise<void>;
}
export interface FakeQuery extends Query {
  options: Options;
  calls: { interrupt: number; setModel: string[]; setPermissionMode: string[]; close: number };
  crash(error: Error): void;                  // faz o iterador lançar
}
```

O roteiro padrão do `FakeSdk` (sem `onTurn`):
1. na primeira mensagem de cada query, emite `sdkInit` com uma sessão nova — ou a de `options.resume`, se houver e não for `forkSession`;
2. emite `sdkStateChanged('running')`, dois `sdkTextDelta`, um `sdkAssistant` e `sdkResult('success')`.

O `interrupt()` da query falsa resolve quem estiver em `waitForInterrupt()` e emite `sdkResult('error_during_execution')`.

Regras do `Agent`:
- **Início do processo:** o processo só sobe no primeiro `send`.
  - As opções seguem as Global Constraints.
  - `resume = record.sessionId ?? record.resumeFrom?.sessionId`.
  - `forkSession = record.resumeFrom?.fork ?? false`.
  - O `permissionMode` salvo sempre vai nas opções, porque a retomada não o restaura sozinha.
- **Envio:** `send` emite `user_message` (`source: 'app'`) e `state: working`, e empurra a mensagem na fila de entrada — com o turno em andamento, ela fica na fila.
- **Mensagens do SDK:** cada uma passa pelo normalizador e cada evento vai para o log.
  - `session` grava `record.sessionId`, limpa `resumeFrom` e chama `onChange`.
  - `turn_end` encerra o turno. Se não houver outro na fila nem pedido pendente, o estado vai para `idle`; se `isError` e o subtipo não for `error_during_execution`, vai para `error`.
- **Pedidos:** um pedido do broker põe o estado em `waiting`; a resposta volta para `working`. Uma decisão `approve_plan` chama `setMode(followUpMode)`.
- **Parar:** `interrupt` chama `broker.cancelAll()` e `query.interrupt()`, e emite o aviso `info`/`interrupted` com a mensagem `Interrompido pelo usuário.`.
- **Falha do processo:** se o iterador lançar exceção, emite o aviso `error`/`process_error` com a mensagem do erro e o estado `error`, e descarta a query — o próximo `send` retoma a sessão.
- **Sono:** `idleTimeoutMs` sem atividade, sem turno ativo e sem pedido pendente → `sleep()`, que fecha a query e põe o estado em `sleeping`.
- **Configurações:** `setModel`/`setMode` gravam no `record`, chamam a query viva (se houver) e emitem `settings`.
- **Atividade e `summary`:** `lastActivityAt` é atualizado a cada `send` e a cada mensagem do SDK; o `summary` inclui `pending` do broker e `lastSeq` do log.

- [ ] **Step 1: Escrever o `FakeSdk` e os testes do `Agent`**

`agent.test.ts` (log em diretório temporário; `vi.useFakeTimers()` onde houver tempo):
- `first send starts a query with the preset, cwd, model and mode` — confere `options.systemPrompt`, `settingSources`, `includePartialMessages`, `env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS === '1'`, `cwd`, `model`, `permissionMode`;
- `a scripted turn produces user_message, working, deltas, assistant_message and idle` — tipos de evento em ordem;
- `a second send reuses the running query`;
- `a permission request moves to waiting and back to working after respond`;
- `setModel and setMode reach the live query and emit settings`;
- `setMode rejects bypassPermissions when running as root`;
- `interrupt cancels a pending request` — roteiro que pede permissão e espera; `interrupt()` → evento `request_resolved` com `cancelled`, aviso `interrupted`, estado final `idle`, `pending()` vazio (Review Focus 3);
- `sleeps after the idle timeout and resumes with the saved session and mode` — avançar 1 800 000 ms → `sleeping` e `calls.close === 1`; novo `send` → segunda query com `options.resume === sessionId` e `options.permissionMode` igual ao salvo;
- `a crashed query sets error and the next send resumes`;
- `resumeFrom with fork starts with forkSession and records the new session id`;
- `close ends the query and marks the record closed`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run packages/service/test/agent.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `sdk.ts`, `inputQueue.ts` e `agent.ts`**

- [ ] **Step 4: Rodar e ver passar (suíte inteira)**

Run: `npx vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/service
git commit -m "feat(service): agente com sessão do SDK, sono e retomada"
```

### Task 6: Pastas, conversas antigas e informações do host

**Files:**
- Create: `packages/service/src/fsBrowse.ts`, `packages/service/src/sessions.ts`, `packages/service/src/hostInfo.ts`
- Test: `packages/service/test/fsBrowse.test.ts`, `packages/service/test/sessions.test.ts`, `packages/service/test/hostInfo.test.ts`

**Interfaces:**
- Consumes: `SdkAdapter`, `FakeSdk` e `ServiceError` (Task 5), `cleanUserText`/`toolResultText` (Task 3)
- Produces:

```ts
// fsBrowse.ts
export async function listDirs(path: string): Promise<DirListing>;
// sessions.ts
export async function listOldSessions(sdk: SdkAdapter, dir: string, offset: number, limit: number):
  Promise<{ sessions: SessionSummary[]; hasMore: boolean }>;
export async function importHistory(sdk: SdkAdapter, sessionId: string, dir: string, maxMessages: number): Promise<AgentEvent[]>;
// hostInfo.ts
export function createHostInfo(deps: { sdk: SdkAdapter; homeDir: string; isRoot: boolean; user: string;
  hostname: string; serviceVersion: string; sdkVersion: string; claudeCodeVersion: () => string | null;
  now?: () => number }): () => Promise<HostInfo>;
```

Regras:
- **`listDirs`:**
  - caminho relativo → `bad_request`; inexistente → `not_found`;
  - devolve só diretórios, sem os ocultos (nome começando com `.`), em ordem alfabética, no máximo 500;
  - `parent` é `null` na raiz `/`.
- **`listOldSessions`:**
  - chama `listSessions({ dir, offset, limit, includeWorktrees: false })`;
  - `title` = `customTitle ?? summary ?? firstPrompt ?? '(sem título)'`;
  - `fileSize`/`gitBranch` viram `null` quando faltarem;
  - `hasMore` = `sessions.length === limit`.
- **`importHistory`:**
  - lê `getSessionMessages(sessionId, { dir })` e usa só as últimas `maxMessages`;
  - `user` com texto → `user_message` (`source: 'history'`, texto passado por `cleanUserText`);
  - `user` com `tool_result` → `tool_result`;
  - `assistant` → `assistant_message` (`source: 'history'`);
  - termina com o aviso `info`/`history_imported` e a mensagem `<n> mensagens anteriores importadas.`.
- **`createHostInfo`:**
  - abre uma query de sonda com fila vazia, sem enviar nenhuma mensagem, com `cwd: homeDir` e o preset;
  - espera `initializationResult()`, lê `supportedModels()` e `accountInfo()` (usa só `subscriptionType`), e fecha a sonda;
  - o resultado fica em cache por 600 000 ms;
  - `permissionModes` não inclui `bypassPermissions` quando `isRoot`.

- [ ] **Step 1: Escrever os testes**

- **`fsBrowse.test.ts`** (pasta temporária com `a/`, `b/`, `.oculta/` e um arquivo):
  - `lists only visible directories sorted`;
  - `rejects a relative path`;
  - `reports not_found for a missing path`;
  - `parent of / is null`.
- **`sessions.test.ts`:**
  - `asks the SDK without other worktrees and with paging`;
  - `falls back through the title fields`;
  - `hasMore is true when the page is full`;
  - `importHistory keeps the last N messages, cleans IDE tags and ends with a notice`.
- **`hostInfo.test.ts`:**
  - `hides bypassPermissions for root`;
  - `maps models and subscription`;
  - `never sends a message to the probe and closes it`;
  - `caches for ten minutes`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run packages/service/test/fsBrowse.test.ts packages/service/test/sessions.test.ts packages/service/test/hostInfo.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `fsBrowse.ts`, `sessions.ts` e `hostInfo.ts`**

- [ ] **Step 4: Rodar e ver passar**

Run: `npx vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/service
git commit -m "feat(service): pastas, conversas antigas e informações do host"
```

### Task 7: Registro e gerente de agentes

**Files:**
- Create: `packages/service/src/agentStore.ts`, `packages/service/src/agentManager.ts`
- Test: `packages/service/test/agentManager.test.ts`

**Interfaces:**
- Consumes: `Agent`/`AgentRecord` (Task 5), `EventLog` (Task 2), `importHistory` (Task 6), `ServiceError`
- Produces:

```ts
export class AgentStore {
  constructor(file: string);               // <dataDir>/agents.json
  load(): AgentRecord[];                   // [] se o arquivo não existir
  save(records: AgentRecord[]): void;      // grava em arquivo temporário e renomeia
}
export interface ManagerListener { onEvent(envelope: EventEnvelope): void; onAgent(summary: AgentSummary): void }
export class AgentManager {
  constructor(deps: { dataDir: string; sdk: SdkAdapter; idleTimeoutMs: number; historyImportLimit: number; isRoot: boolean });
  restore(): void;
  create(input: { name: string; cwd: string; model: string; permissionMode: PermissionModeId;
                  resume?: { sessionId: string; fork: boolean } }): Promise<AgentSummary>;
  list(): AgentSummary[];                  // só os não fechados, mais antigos primeiro
  get(agentId: string): Agent;             // ServiceError('not_found') se não existir ou estiver fechado
  history(agentId: string, beforeSeq: number | null, limit: number): { events: EventEnvelope[]; hasMore: boolean };
  since(agentId: string, seq: number): EventEnvelope[];
  close(agentId: string): Promise<void>;
  subscribe(listener: ManagerListener): () => void;
  activeTurns(): number;
  shutdown(): Promise<void>;               // dorme todos os agentes
}
```

Regras:
- **`create`:**
  - gera `agentId` com `randomUUID()`, valida `cwd` absoluto (`bad_request`) e recusa `bypassPermissions` como root;
  - com `resume`, grava `resumeFrom` e acrescenta ao log os eventos de `importHistory(sdk, resume.sessionId, cwd, historyImportLimit)` antes de devolver;
  - persiste e emite `onAgent`.
- **Cada evento de um agente** passa por todos os listeners (`onEvent`); cada `onChange` do agente persiste o registro e emite `onAgent`.
- **`restore`:**
  - carrega os registros, cria o `EventLog` de cada um e faz `load()`;
  - agentes não fechados voltam como `sleeping`;
  - se o último evento `state` do log for `working` ou `waiting`, acrescenta o aviso `warn`/`service_restarted` com a mensagem `O serviço foi reiniciado; o trabalho em andamento foi interrompido.` e o estado `sleeping`.

- [ ] **Step 1: Escrever os testes**

- `create persists the record and returns an idle summary`;
- `create with resume imports history before the first message`;
- `restore turns working agents into sleeping with a notice` — registro gravado com um log cujo último `state` é `working` → depois de `restore()`: estado `sleeping`, último aviso `service_restarted`; `send` → query com `resume` igual à sessão gravada (Review Focus 4);
- `listeners receive envelopes and summaries until unsubscribed`;
- `close hides the agent from list and persists closed`;
- `the store survives a missing file and writes through a temp file`;
- `get of an unknown agent throws not_found`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run packages/service/test/agentManager.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `AgentStore` e `AgentManager`**

- [ ] **Step 4: Rodar e ver passar**

Run: `npx vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/service
git commit -m "feat(service): registro persistido e gerente de agentes"
```

### Task 8: Dispatcher e servidor WebSocket

**Files:**
- Create: `packages/service/src/dispatcher.ts`, `packages/service/src/server.ts`
- Test: `packages/service/test/dispatcher.test.ts`, `packages/service/test/server.test.ts`

**Interfaces:**
- Consumes: `AgentManager` (Task 7), `listDirs`/`listOldSessions`/`createHostInfo` (Task 6), `parseClientMessage` (Task 1), `ServiceError`
- Produces:

```ts
export type Dispatch = (request: ClientRequest) => Promise<unknown>;
export function createDispatcher(deps: { manager: AgentManager; sdk: SdkAdapter; hostInfo: () => Promise<HostInfo> }): Dispatch;
export interface ServerHandle { port: number; address: string; close(): Promise<void> }
export function startServer(deps: { manager: AgentManager; dispatch: Dispatch; token: string; serviceVersion: string;
  port?: number; helloTimeoutMs?: number }): Promise<ServerHandle>;
```

Regras:
- **Dispatcher:** cada `ClientRequest` vai para o método correspondente.
  - `agent.send`, `agent.interrupt`, `agent.setModel`, `agent.setMode` e `agent.close` devolvem `{}`.
  - `agent.respond` com resposta `ok: false` → `ServiceError('bad_request', …)`.
- **Servidor:** `new WebSocketServer({ host: '127.0.0.1', port: deps.port ?? 0, maxPayload: 1_048_576 })`.
- **Antes do `hello`:**
  - sem `hello` válido em `helloTimeoutMs` (padrão 5000) → fecha;
  - token errado → `{ type: 'error', code: 'unauthorized' }` e fecha;
  - versão diferente de `PROTOCOL_VERSION` → `protocol_mismatch` e fecha.
- **Depois do `hello`:** envia `welcome` com `manager.list()`, depois os eventos de `manager.since(agentId, cursor)` para cada cursor de agente conhecido, e passa a repassar todo `onEvent`/`onAgent`.
- **Requests:** mensagem inválida → `response` `ok: false` com `bad_request`; `ServiceError` → o código dele; outra exceção → `internal` (registra no log).
- **Robustez:** `ws.on('error')` tratado em todo socket; a assinatura no manager é removida ao fechar.

- [ ] **Step 1: Escrever os testes**

- **`dispatcher.test.ts`:**
  - `routes each request type`;
  - `unknown agent becomes not_found`;
  - `an invalid decision becomes bad_request`.
- **`server.test.ts`** (servidor real em porta 0, cliente `ws`, `FakeSdk` + manager em pasta temporária):
  - `listens on 127.0.0.1 only`;
  - `rejects a wrong token and closes`;
  - `does not crash on a multibyte token` — token com 64 caracteres incluindo `é` → `unauthorized`, e um segundo cliente com o token certo ainda conecta (Review Focus 1);
  - `closes when hello never arrives` (`helloTimeoutMs: 100`);
  - `rejects another protocol version`;
  - `welcome lists agents and replays events after each cursor`;
  - `replays missing events after a cursor, including request_resolved` — agente com pedido respondido; cliente reconecta com o cursor anterior ao `request` → recebe `request` e `request_resolved`, sem eventos repetidos (Review Focus 2);
  - `routes a request and reports errors with codes`;
  - `broadcasts live events only to authenticated clients`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run packages/service/test/dispatcher.test.ts packages/service/test/server.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `dispatcher.ts` e `server.ts`**

- [ ] **Step 4: Rodar e ver passar**

Run: `npx vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/service
git commit -m "feat(service): dispatcher e servidor WebSocket com token"
```

### Task 9: Ponto de entrada, build e ferramentas de desenvolvimento

**Files:**
- Create: `packages/service/src/files.ts`, `packages/service/src/main.ts`, `packages/service/src/version.ts`
- Create: `packages/service/scripts/build.mjs`
- Create: `tools/dev-service.mjs`, `tools/service-cli.mjs`
- Test: `packages/service/test/main.test.ts`

**Interfaces:**
- Consumes: tudo das Tasks 2–8; para as ferramentas, `runSsh`/`openTunnel` de `spikes/fase0/local/ssh.mjs` (provisório até o Plano 2)
- Produces:

```ts
// files.ts
export function writeJsonAtomic(path: string, data: unknown, mode?: number): void; // padrão 0o600; tmp + chmod + rename
// version.ts
export const SERVICE_VERSION: string;   // injetado pelo build (esbuild define); "0.0.0-dev" nos testes
// main.ts
export class AlreadyRunningError extends Error {}
export async function runService(opts: { home: string; sdk: SdkAdapter; idleTimeoutMs?: number; heartbeatMs?: number;
  isRoot?: boolean }): Promise<{ port: number; stop(): Promise<void> }>;
```

- `dist/` gerado pelo build:
  - `dist/service.mjs`: bundle ESM; `@anthropic-ai/claude-agent-sdk` e `ws` ficam de fora;
  - `dist/package.json`: `name` `escritorio-ia-service`, a versão, `"type": "module"` e as dependências exatas;
  - `dist/package-lock.json`: gerado com `npm install --package-lock-only --ignore-scripts`.
- `tools/dev-service.mjs <deploy|start|stop|status>`:
  - `deploy` envia `dist/` para `~/.escritorio-ia/service/app/` e roda, nessa pasta, `PATH=$HOME/.escritorio-ia/runtime/node/bin:$PATH npm ci --omit=dev --ignore-scripts`;
  - `start` executa `cd ~/.escritorio-ia/service/app && (PATH=… setsid nohup node service.mjs >> ../logs/service.log 2>&1 < /dev/null &)`;
  - `stop` encerra o processo pelo `pid` do `server.json`;
  - `status` mostra `state.json`.
- `tools/service-cli.mjs <comando>`: lê o `server.json` pelo ssh, abre o túnel, faz o `hello` e executa um destes comandos:
  - `info`;
  - `dirs <caminho>`;
  - `sessions <dir>`;
  - `agents`;
  - `create <cwd> <nome> [modelo] [modo]`;
  - `send <agentId> <texto>` — espera o `turn_end`, aprova pedidos só com `--approve-once` e nega os outros;
  - `watch <agentId> [cursor]`;
  - `interrupt <agentId>`;
  - `model <agentId> <modelo>`;
  - `mode <agentId> <modo>`;
  - `close <agentId>`.

  Sempre encerra o túnel num `finally`.

Regras do `runService`:
- **Pastas:** cria `service/`, `service/data/` e `service/logs/`.
- **Instância única:** se o `server.json` existente tiver um `pid` vivo (`process.kill(pid, 0)`), lança `AlreadyRunningError`.
- **Arranque:** gera o token, chama `manager.restore()`, sobe o servidor e grava o `server.json` com `writeJsonAtomic`.
- **Batimento:** atualiza o `state.json` a cada `heartbeatMs` (padrão 10 000).
- **`stop()`:** para o batimento, chama `manager.shutdown()` e `server.close()`, e apaga o `server.json`.
- **Execução direta:** quando o arquivo é executado diretamente (bundle), usa `realSdk`, `home` = `ESCRITORIO_HOME` ou `~/.escritorio-ia`, trata `SIGTERM`/`SIGINT` com `stop()` + `process.exit(0)` e loga em `service/logs/service.log`.

- [ ] **Step 1: Escrever os testes**

- `writeJsonAtomic replaces an existing file with mode 0600` — `it.skipIf(process.platform === 'win32')` para o modo; o conteúdo é checado em qualquer sistema;
- `runService writes server.json with a 64-hex token and a port, and a heartbeat` — `FakeSdk`, `home` temporário, `heartbeatMs: 50`;
- `a second runService on the same home throws AlreadyRunningError`;
- `stop removes server.json`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run packages/service/test/main.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `files.ts`, `version.ts` e `main.ts`; depois `scripts/build.mjs` e as duas ferramentas**

- [ ] **Step 4: Rodar a suíte, checar tipos e gerar o build**

Run: `npx vitest run && npm run typecheck && node packages/service/scripts/build.mjs && node --check packages/service/dist/service.mjs`
Expected: PASS, nenhum erro de tipo, `dist/service.mjs`, `dist/package.json` e `dist/package-lock.json` presentes.

- [ ] **Step 5: Commit**

```bash
git add packages/service tools .gitignore
git commit -m "feat(service): ponto de entrada, build e ferramentas de desenvolvimento"
```

(`packages/service/dist/` entra no `.gitignore`.)

### Task 10: Smoke test no servidor real (executada pelo controlador)

**Files:**
- Modify: `docs/superpowers/spikes/2026-11-22-fase0-resultados.md` (acrescentar a seção "Fase 1 · Plano 1 — smoke no servidor")

**Interfaces:**
- Consumes: build e ferramentas da Task 9; `ESCRITORIO_SSH_PW` só no ambiente do controlador

Pasta de trabalho dos agentes: só `/root/escritorio-ia-teste`. Em `/root/orbit-gabriel`, só `sessions` (leitura).

- [ ] **Step 1: Publicar e iniciar**

Run: `node tools/dev-service.mjs deploy && node tools/dev-service.mjs start && node tools/dev-service.mjs status`
Expected: o `start` volta em poucos segundos, sem travar a sessão SSH — valida a correção `(setsid nohup … &)` do spike; o `state.json` mostra o `pid` e `activeTurns: 0`.

- [ ] **Step 2: Informações e consultas**

Run: `node tools/service-cli.mjs info`, `node tools/service-cli.mjs dirs /root` e `node tools/service-cli.mjs sessions /root/orbit-gabriel`.
Expected:
- `isRoot: true`, `permissionModes` sem `bypassPermissions` e `models` com `opus`, `sonnet` e `haiku`;
- `escritorio-ia-teste` e `orbit-gabriel` na lista de pastas;
- ~23 conversas, todas com a pasta `/root/orbit-gabriel`.

- [ ] **Step 3: Conversa com permissão**

Run: `node tools/service-cli.mjs create /root/escritorio-ia-teste teste haiku default`, depois `node tools/service-cli.mjs send <id> "Use a ferramenta Write para criar smoke.txt com o conteúdo ok" --approve-once`.
Expected: eventos `request` e `request_resolved` (`allowed`) e `turn_end` com `success`; `smoke.txt` contém `ok`.

- [ ] **Step 4: Modelo, interrupção e retomada por cursor**

Run:
1. `node tools/service-cli.mjs model <id> sonnet` e `send <id> "Diga oi"`;
2. `send <id> "Conte de 1 a 600, um número por linha"` interrompido com `interrupt <id>`;
3. `watch <id> <cursor anterior>`.

Expected:
- a resposta ao "Diga oi" vem com `model` igual a `claude-sonnet-5-5`;
- a contagem termina com o aviso `interrupted` e o estado `idle`;
- o `watch` devolve os eventos depois do cursor, sem buracos.

- [ ] **Step 5: Reinício do serviço**

Run: `node tools/dev-service.mjs stop && node tools/dev-service.mjs start && node tools/service-cli.mjs agents` e `send <id> "Qual arquivo você criou antes?"`.
Expected: o agente aparece `sleeping`; a resposta menciona `smoke.txt` (a sessão foi retomada).

- [ ] **Step 6: Limpar e registrar**

Run: `node tools/service-cli.mjs close <id>`, `node tools/dev-service.mjs stop`, `node spikes/fase0/local/ssh.mjs "rm -f /root/escritorio-ia-teste/smoke.txt; pgrep -fc '[s]ervice.mjs'"`.
Expected: `0` processos. Depois, acrescentar os resultados ao relatório e commitar:

```bash
git add docs/superpowers/spikes/2026-11-22-fase0-resultados.md
git commit -m "docs: smoke do serviço no servidor real"
```
