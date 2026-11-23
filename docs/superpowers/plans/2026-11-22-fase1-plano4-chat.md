# Fase 1 · Plano 4 — Chat estilo VS Code e conversas antigas: Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preencher a gaveta de chat (Plano 3) com o chat visual no estilo do VS Code:
- respostas formatadas em tempo real;
- cartões de ferramentas com diff;
- permissões, perguntas e planos;
- seletores de modelo e modo, botão Parar e barra de contexto;
- fila de mensagens.

O plano também cria o painel de salas, com importação de conversas antigas do servidor, e o resumo do que aconteceu enquanto o app esteve fechado. Ele fecha os 8 critérios de aceite da Fase 1.

**Architecture:** Tudo no renderer, em `vendor/pixel-agents/webview-ui/src/escritorio/chat/`.
- Um redutor puro (`chatReducer`) transforma envelopes de eventos do protocolo em itens de chat.
- O hook `useAgentChat` carrega o histórico (`agent.history`), assina os eventos ao vivo (`window.escritorio.chat.subscribe`) e expõe os comandos.
- Os componentes só desenham itens e chamam comandos.
- O processo principal ganha três chamadas de sala (`listSessions`, `importSession`, `launch`) e o resumo de ausência.

**Tech Stack:** React 19 + Tailwind 4 (do Pixel Agents), `react-markdown` + `remark-gfm` + `rehype-highlight` (versões estáveis mais recentes, fixadas sem `^` na hora da instalação), `diff` (idem), vitest 4.1.12, `@escritorio-ia/protocol`.

**Spec:** `docs/superpowers/specs/2026-11-22-escritorio-virtual-design.md` (§5.4, §6 fluxos 4–8, §7, §9 Fase 1 e critérios de aceite) e `docs/superpowers/spikes/2026-11-22-fase0-resultados.md` (§1 formatos de `canUseTool`/`AskUserQuestion`/`ExitPlanMode`; §4.4 botões de permissão; §4.5 importação; §4.7 modelo real por mensagem).

## Global Constraints

- **Textos da interface em pt-BR.**
- **Markdown seguro:** HTML cru nunca é renderizado (sem `rehype-raw`); links abrem fora do app (a janela já bloqueia navegação, Plano 3).
- **Modos no seletor:**
  - rótulos: `default` = `Manual`, `acceptEdits` = `Aceitar edições`, `plan` = `Plano`, `auto` = `Auto`;
  - `bypassPermissions` só aparece se `hostInfo.permissionModes` o incluir — nunca como root;
  - `Auto` fica desabilitado quando o modelo atual tem `supportsAutoMode: false`.
- **Seletor de modelo:** opções de `host.info.models` (`displayName`). O modelo real de cada resposta (`assistant_message.model`) aparece discreto sob a resposta.
- **Cartão de permissão:**
  - botões `Permitir` (`once`), `Permitir nesta conversa` (`session`), `Sempre neste projeto` (`project`, só se `canPersist`) e `Negar` (com motivo opcional; padrão `Negado pelo usuário`);
  - pergunta: uma opção por `label` (`multiSelect` = caixas; senão botões de escolha única), mais `Outra resposta` (texto livre); a resposta vai como `answers[question]` (várias escolhas juntas com `, `);
  - plano: `Aprovar e aceitar edições` (`approve_plan` `acceptEdits`), `Aprovar e revisar cada edição` (`approve_plan` `default`), `Continuar planejando` (`reject_plan` com o texto digitado, padrão `Continue planejando.`).
- **Envio:** `Enter` envia e `Shift+Enter` quebra linha. Com o agente trabalhando, a mensagem vai mesmo assim (fila do SDK) e aparece marcada `na fila` até o turno seguinte começar.
- **Histórico:** primeira página de 200 eventos; páginas anteriores de 200 ao rolar para o topo.
- **Deltas:** são agrupados pelo `messageId`; `messageId` vazio junta-se à resposta em andamento (ruling da Task 3 do Plano 1).
- **Conversas antigas:**
  - páginas de 30;
  - padrão `Abrir uma cópia` quando a última modificação tem menos de 10 minutos (pode estar aberta no VS Code), senão `Continuar a conversa`; as duas opções ficam sempre disponíveis.
- **Resumo de ausência:** um único aviso por abertura do app, `Enquanto você estava fora: <n> terminaram, <m> esperam você.` (só os números maiores que zero); nenhum aviso se nada mudou.
- **Commits:** cada tarefa termina com commit no branch `fase1/chat`.

## Review Focus

1. **Resposta chegando em pedaços sem `messageId`** → o texto aparece numa única bolha, não em várias. Teste: Task 1, `groups deltas without a message id into the in-progress bubble`.
2. **Reabrir o chat no meio de um turno** → histórico + eventos ao vivo sem repetir nem perder (deduplicação por `seq`). Teste: Task 1, `history and live events merge without duplicates`.
3. **Responder um pedido que já foi resolvido em outro lugar** → o cartão mostra o resultado e não envia nada. Teste: Task 4, `resolved requests are read-only`.
4. **Markdown com HTML ou script** → aparece como texto, sem executar. Teste: Task 2, `renders raw HTML as text`.
5. **Importar conversa recente** → o padrão é a cópia. Teste: Task 6, `defaults to a copy when the session changed in the last 10 minutes`.

---

### Task 1: Redutor do chat e `useAgentChat`

**Files:**
- Create: `vendor/pixel-agents/webview-ui/src/escritorio/chat/chatReducer.ts`, `.../chat/useAgentChat.ts`
- Test: `vendor/pixel-agents/webview-ui/test/escritorio/chatReducer.test.ts`

**Interfaces:**
- Consumes: `EventEnvelope`, `AgentEvent`, `AgentSummary`, `Decision`, `PermissionModeId`, `HostInfo` (protocolo); `window.escritorio.chat` (Plano 3, `api.ts`)
- Produces:

```ts
export type ChatItem =
  | { kind: 'user'; seq: number; text: string; source: 'app' | 'history'; queued: boolean }
  | { kind: 'assistant'; seq: number; messageId: string; model: string | null; text: string; thinking: string; streaming: boolean; toolUseIds: string[] }
  | { kind: 'tool'; seq: number; toolUseId: string; name: string; input: unknown; result: { isError: boolean; content: string } | null }
  | { kind: 'request'; seq: number; request: PendingRequest; outcome: 'allowed' | 'denied' | 'answered' | 'cancelled' | null }
  | { kind: 'turn'; seq: number; subtype: string; isError: boolean; durationMs: number; costUsd: number | null }
  | { kind: 'notice'; seq: number; level: 'info' | 'warn' | 'error'; message: string };
export interface ChatState { items: ChatItem[]; firstSeq: number | null; lastSeq: number; state: AgentState;
  model: string | null; mode: PermissionModeId | null; usedTokens: number | null; hasMoreHistory: boolean }
export const initialChatState: ChatState;
export function chatReducer(state: ChatState, action:
  | { type: 'history'; events: EventEnvelope[]; hasMore: boolean }   // páginas antigas, inseridas no começo
  | { type: 'live'; envelope: EventEnvelope }
  | { type: 'summary'; summary: AgentSummary }): ChatState;
export function useAgentChat(key: AgentKey | null): { state: ChatState; hostInfo: HostInfo | null; loadOlder(): Promise<void>;
  send(text: string): Promise<void>; interrupt(): Promise<void>; setModel(m: string): Promise<void>;
  setMode(m: PermissionModeId): Promise<void>; respond(requestId: string, d: Decision): Promise<void> };
```

Regras do redutor:
- **Deduplicação:** envelopes com `seq` ≤ `lastSeq` (ao vivo) ou já presentes (histórico) são ignorados.
- **Deltas:**
  - `assistant_delta` anexa texto ao item `assistant` com o mesmo `messageId`; se ele não existir, cria um com `streaming: true`;
  - `messageId` vazio anexa ao último item `assistant` com `streaming: true`, ou cria um.
- **Resposta final:** `assistant_message` substitui o texto pelo dos blocos `text`, preenche `thinking` e `model`, marca `streaming: false` e cria um item `tool` por bloco `tool_use`, registrando os ids em `toolUseIds`.
- **`tool_result`:** preenche o `result` do item `tool` com o mesmo id; se o item não existir (resultado de um subagente), o evento é ignorado.
- **Pedidos:** `request` cria um item `request`; `request_resolved` preenche o `outcome` dele.
- **Itens de rodapé:** `turn_end` cria o item `turn`, marca `streaming: false` no que estiver em andamento e tira o `queued` das mensagens; `notice` cria o item `notice`.
- **Cabeçalho:** `settings` atualiza `model`/`mode`; `context` atualiza `usedTokens`; `state` atualiza `state`.
- **Fila:** um `user_message` com o agente em `working` ou `waiting` nasce com `queued: true`.

O hook:
- na montagem, chama `agent.history(null, 200)` e assina os eventos ao vivo;
- ao receber `chat.onResync` do agente, volta ao estado inicial e recarrega o histórico;
- `loadOlder` busca `agent.history(firstSeq, 200)`;
- o `hostInfo` vem de `host.info`, com cache por servidor.

- [ ] **Step 1: Testes do redutor**:
  - `streams deltas into one assistant bubble and finalizes it`;
  - `groups deltas without a message id into the in-progress bubble` (Review Focus 1);
  - `links tool_use blocks to their results`;
  - `request then request_resolved sets the outcome`;
  - `turn_end closes streaming and clears queued flags`;
  - `history and live events merge without duplicates` (Review Focus 2);
  - `older history pages are prepended in order`;
  - `settings, context and state update the header fields`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(chat): redutor de eventos e hook do agente"`.

### Task 2: Markdown, código e raciocínio

**Files:**
- Create: `.../chat/MarkdownView.tsx`, `.../chat/ThinkingBlock.tsx`
- Modify: `vendor/pixel-agents/webview-ui/package.json` (dependências de markdown fixadas)
- Test: `.../test/escritorio/markdownView.test.tsx`

Regras:
- **`MarkdownView`:** GFM (tabelas, listas de tarefa, riscado); blocos de código com destaque de sintaxe e botão `Copiar` (copia o código bruto); código inline monoespaçado.
- **`ThinkingBlock`:** recolhido por padrão, rótulo `Raciocínio`; não aparece se o texto estiver vazio.

- [ ] **Step 1: Testes**:
  - `renders headings, lists and GFM tables`;
  - `highlights fenced code and copies the raw code`;
  - `renders raw HTML as text` (Review Focus 4): `<script>alert(1)</script><b>x</b>` aparece como texto e nenhum elemento `script`/`b` é criado;
  - `thinking is collapsed and hidden when empty`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(chat): markdown, código e raciocínio"`.

### Task 3: Cartões de ferramentas e diff

**Files:**
- Create: `.../chat/ToolCard.tsx`, `.../chat/DiffView.tsx`
- Modify: `vendor/pixel-agents/webview-ui/package.json` (`diff`)
- Test: `.../test/escritorio/toolCard.test.tsx`

**Interfaces:**
- Consumes: `describeTool(name, input)` de `@escritorio-ia/protocol` (criado no Plano 3, Task 5)
- Produces: `DiffView({ oldText, newText, path })` e `ToolCard({ item })`.

Regras por ferramenta (cabeçalho = `describeTool`; corpo recolhível):

| Ferramenta | Corpo |
|---|---|
| `Edit` | diff `old_string` → `new_string` |
| `MultiEdit` | um diff por edição |
| `Write` | diff de vazio → `content` |
| `Bash` | o comando em bloco de código e a saída (`result.content`) |
| `Read` | caminho e intervalo de linhas |
| `Grep`/`Glob` | padrão e resultado |
| `WebFetch`/`WebSearch` | URL ou consulta |
| `Task`/`Agent` | a descrição da subtarefa |
| `TodoWrite` | a lista de tarefas com marcação de feitas |
| outras | o `input` em JSON formatado |

- **Diff:** mostra `+N −M` no cabeçalho, linhas adicionadas em verde e removidas em vermelho.
- **Resultado com erro:** borda vermelha e o texto do erro.
- **Sem resultado ainda:** indicador `rodando…`.

- [ ] **Step 1: Testes**:
  - `edit shows a diff with counts`;
  - `write diffs against empty`;
  - `bash shows command and output`;
  - `todo list renders checkmarks`;
  - `error results are highlighted`;
  - `unknown tools fall back to JSON`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(chat): cartões de ferramentas com diff"`.

### Task 4: Cartões de permissão, pergunta e plano

**Files:**
- Create: `.../chat/RequestCard.tsx`
- Test: `.../test/escritorio/requestCard.test.tsx`

**Interfaces:**
- Produces: `RequestCard({ item, onRespond(requestId: string, decision: Decision): Promise<void> })`.

Regras:
- **Pré-visualização na permissão** (do `input`):
  - `Bash` mostra o comando;
  - `Edit`/`Write` mostram o diff (`DiffView`);
  - as outras mostram o `description`/JSON.
- **Botões e decisões:** os das Global Constraints.
- **Pedido resolvido** (`outcome` preenchido): o cartão vira só leitura (`Permitido`/`Negado`/`Respondido`/`Cancelado`) e não envia nada (Review Focus 3).
- **Enquanto a resposta viaja,** os botões ficam desabilitados. Um erro devolvido aparece no cartão e reabilita os botões.

- [ ] **Step 1: Testes**:
  - `permission buttons send once, session and deny with reason`;
  - `project button only when canPersist`;
  - `question sends single and multi answers keyed by question text`;
  - `question accepts a free-text answer`;
  - `plan approve sends the chosen mode; continue planning sends the feedback`;
  - `resolved requests are read-only`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(chat): permissões, perguntas e planos"`.

### Task 5: Cabeçalho, compositor e montagem da gaveta

**Files:**
- Create: `.../chat/ChatHeader.tsx`, `.../chat/Composer.tsx`, `.../chat/MessageList.tsx`
- Modify: `vendor/pixel-agents/webview-ui/src/escritorio/ChatDrawer.tsx` (troca a casca do Plano 3 pelo chat completo)
- Test: `.../test/escritorio/chatDrawer.test.tsx`

Regras:
- **`ChatHeader`:**
  - nome do agente, `servidor · pasta` e um selo de estado:

    | Estado | Selo |
    |---|---|
    | `working` | `Trabalhando` |
    | `waiting` | `Esperando você` |
    | `idle` | `Pronto` |
    | `sleeping` | `Dormindo` |
    | `error` | `Erro` |
    | servidor offline | `Servidor offline` |

  - seletores de modelo e modo (regras das Global Constraints);
  - barra de contexto: `usedTokens` / máximo (1 000 000, ou 200 000 para `haiku-4-5`), com o texto `<n>% do contexto`;
  - botão `Parar`, visível quando `working`.
- **`MessageList`:**
  - desenha os itens na ordem (`user`, `assistant` com `MarkdownView`, `ThinkingBlock` e o modelo real em texto pequeno, `tool` com `ToolCard`, `request` com `RequestCard`, `turn` como rodapé discreto `concluído em <s>s`, `notice` como faixa);
  - rolagem automática para o fim quando o usuário já está no fim;
  - `loadOlder` ao chegar no topo.
- **`Composer`:**
  - caixa de texto que cresce até 8 linhas, botão `Enviar`;
  - regras de `Enter`/`Shift+Enter`;
  - desabilitado com o servidor offline (`Servidor offline — reconectando…`).

- [ ] **Step 1: Testes** (com `window.escritorio` falso):
  - `sends on Enter and inserts a newline on Shift+Enter`;
  - `shows Stop only while working and calls interrupt`;
  - `model and mode selectors call setModel and setMode`;
  - `hides bypass for root and disables Auto for models without it`;
  - `shows the real model under each answer`;
  - `disables the composer when the host is offline`;
  - `loads older history at the top`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(chat): cabeçalho, compositor e gaveta completa"`.

### Task 6: Painel de salas e conversas antigas

**Files:**
- Create: `.../escritorio/RoomsPanel.tsx`, `.../escritorio/ConversationsModal.tsx`
- Modify: `app/src/main/ipc.ts` e `app/src/preload/preload.ts` (`rooms.launch`, `rooms.listSessions`, `rooms.importSession`), `vendor/pixel-agents/webview-ui/src/escritorio/api.ts`, `app/src/main/remoteBridge.ts` (`importSession`)
- Modify: `vendor/pixel-agents/webview-ui/src/escritorio/HostsBar.tsx` (botão `Salas`)
- Test: `.../test/escritorio/conversations.test.tsx`, `app/test/importSession.test.ts`

**Interfaces:**
- Produces (acrescenta a `window.escritorio.rooms`):

```ts
launch(roomId: string): Promise<void>;
listSessions(roomId: string, offset: number, limit: number): Promise<{ sessions: SessionSummary[]; hasMore: boolean }>;
importSession(roomId: string, sessionId: string, fork: boolean): Promise<void>;   // cria agente com resume e abre o chat
```

Regras:
- **`RoomsPanel`:** lista as salas (`nome — servidor · pasta`, estado do servidor), com as ações `Novo agente`, `Conversas antigas` e `Remover sala`. A remoção só é permitida sem agentes abertos na sala.
- **`ConversationsModal`:**
  - lista título, `há <tempo>`, tamanho e branch; `Carregar mais` traz páginas de 30;
  - ao escolher uma conversa, oferece `Abrir uma cópia` e `Continuar a conversa`, com o padrão das Global Constraints (Review Focus 5) e o aviso `Esta conversa mudou há pouco e pode estar aberta no VS Code.` quando for recente.
- **`importSession` no processo principal:** `agent.create` com `resume: { sessionId, fork }`, nome igual ao título da conversa (até 40 caracteres) e personagem novo; depois abre o chat (`onOpenChat`).

- [ ] **Step 1: Testes**:
  - `lists sessions with paging`;
  - `defaults to a copy when the session changed in the last 10 minutes`;
  - `defaults to continue for older sessions`;
  - `importSession creates the agent with resume and opens its chat`;
  - `removing a room with open agents is blocked`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(chat): salas e conversas antigas"`.

### Task 7: Resumo do que aconteceu com o app fechado

**Files:**
- Create: `app/src/main/awaySummary.ts`
- Modify: `app/src/main/remoteBridge.ts` (guarda `lastSeenSeq` por agente em `agents-ui.json` ao fechar o app e ao abrir o chat), `app/src/main/main.ts` (mostra o aviso uma vez após conectar os servidores)
- Test: `app/test/awaySummary.test.ts`

**Interfaces:**
- Produces: `summarizeAway(agents: Array<{ summary: AgentSummary; eventsSinceLastSeen: AgentEvent[] }>): { finished: number; waiting: number } | null`.

Regras:
- `finished` conta os agentes com algum `turn_end` sem erro depois do `lastSeenSeq`.
- `waiting` conta os agentes cujo estado atual é `waiting`.
- Devolve `null` quando os dois são zero.
- O texto segue as Global Constraints.

- [ ] **Step 1: Testes**:
  - `counts finished turns since last seen`;
  - `counts agents waiting now`;
  - `returns null when nothing happened`;
  - `formats only the non-zero parts`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(app): resumo do que aconteceu fora"`.

### Task 8: Aceite no servidor real (executada pelo controlador)

**Files:**
- Modify: `docs/superpowers/spikes/2026-11-22-fase0-resultados.md` (seção "Fase 1 — aceite")

Pasta de trabalho dos agentes nos testes: `/root/escritorio-ia-teste`. `/root/orbit-gabriel` só aparece como sala com conversa importada **em cópia**, perguntando algo que não edita arquivos, no modo Plano.

- [ ] **Step 1: Executável** — `npm run dist -w @escritorio-ia/app` e abrir o `.exe`.
- [ ] **Step 2: Critérios 1 e 2** — conectar o `vps-API` com senha; criar as salas `teste` (`/root/escritorio-ia-teste`) e `orbit` (`/root/orbit-gabriel`).
  Expected: estado `conectado`; duas salas no mapa.
- [ ] **Step 3: Critérios 3, 4 e 5** — criar 2 agentes na sala `teste`, mandar uma tarefa que crie um arquivo (aprovar no cartão), trocar o modelo para Sonnet e o modo para Plano.
  Expected: resposta em tempo real, cartão com diff, personagem animado, aviso do Windows com o chat fechado.
- [ ] **Step 4: Critério 6** — mandar `Conte de 1 a 300, um número por linha`, fechar o app, esperar o fim e reabrir.
  Expected: resumo de ausência; histórico completo.
- [ ] **Step 5: Critério 7** — na sala `orbit`, `Conversas antigas` → abrir uma cópia → perguntar `Em uma frase: qual foi o último assunto?` no modo Plano.
  Expected: resposta coerente; nenhum arquivo de `/root/orbit-gabriel` alterado (`find -newer`).
- [ ] **Step 6: Critério 8** — derrubar a rede (desativar o adaptador por alguns segundos) com um agente trabalhando.
  Expected: `reconectando…` → `conectado`, sem pedir senha de novo e sem perder mensagens.
- [ ] **Step 7: Limpar e registrar** — fechar os agentes de teste, apagar os arquivos criados em `/root/escritorio-ia-teste`, anotar os resultados e commitar com `git commit -m "docs: aceite da Fase 1"`.
