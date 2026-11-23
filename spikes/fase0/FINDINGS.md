# Notas de trabalho do spike (Fase 0)

## Task 1 — ssh.exe + auxiliar de senha

- **Windows OpenSSH 9.5p2 não consegue iniciar o `SSH_ASKPASS` a partir de um caminho com espaços ou acento.**
  Com o auxiliar dentro do repositório (`...\Teste Claudião\Sistemas\Contral de IAs\...`) o ssh falhou com
  `CreateProcessW failed error:2` / `ssh_askpass: posix_spawnp: No such file or directory` e a autenticação
  terminou em `Permission denied` (uma tentativa sem senha enviada).
- **Funciona** copiando `askpass.cmd` + `askpass.mjs` para uma pasta ASCII sem espaços
  (`%LOCALAPPDATA%\escritorio-ia-spike\`): `SSH_ASKPASS=<essa pasta>\askpass.cmd`, `SSH_ASKPASS_REQUIRE=force`,
  `DISPLAY=localhost:0`. Login como `root` OK, `NumberOfPasswordPrompts=1`.
- O `.cmd` chamado pelo ssh.exe funciona (não foi preciso gerar `.exe` com Node SEA nem usar o ssh do Git).
- A saída do auxiliar é exatamente `senha\n` (sem `\r`).
- `UserKnownHostsFile` com caminho com espaços funciona se o valor for passado entre aspas e com `/`:
  `-o UserKnownHostsFile="C:/.../known_hosts"`. `StrictHostKeyChecking=accept-new` gravou a chave ed25519 do servidor.
- As opções `-o` da linha de comando prevalecem sobre o `~/.ssh/config` do usuário (que tem
  `StrictHostKeyChecking no` e `UserKnownHostsFile=/dev/null`); o hash do `~/.ssh/config` não mudou.
- **Impacto na Fase 1:** o app precisa instalar o auxiliar de senha num caminho ASCII sem espaços
  (ex.: `%LOCALAPPDATA%\escritorio-ia\askpass\`), nunca dentro de `Program Files` ou de pastas com acento.

## Task 2 — runtime e SDK no servidor

- Node próprio: `v24.22.3` (latest-v24.x em 2026-11-22), conferido com `sha256sum -c` contra `SHASUMS256.txt`,
  em `~/.escritorio-ia/runtime/node/`. O Node do sistema (v18.19.1) não foi tocado.
- `npm install` do SDK `0.3.330` + `ws` `8.23.0`: 106 pacotes em ~6 s (acesso ao registry OK).
- O SDK trouxe o binário nativo `node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude` → `2.1.330 (Claude Code)`;
  não precisa de `claude` no PATH nem do binário da extensão do VS Code.
- Envio do pacote: `tar.exe` do Windows (bsdtar) com `--format=ustar`, pelo stdin do ssh. O `tar` do Git (GNU/MSYS)
  não serve porque interpreta `C:` em `-C` como host remoto.
- Em `/root` só apareceu `.escritorio-ia`.

## Task 3 — primeira conversa pelo SDK

- **Login reaproveitado:** `system/init.apiKeySource = "none"` e nenhuma `ANTHROPIC_API_KEY` no ambiente → usa o login
  da assinatura que já está em `~/.claude/` no servidor. `accountInfo()` tem os campos
  `email, organization, subscriptionType, apiProvider`; `subscriptionType = "Claude Ultra"` (e-mail não registrado).
- **`settingSources`:** com `['user','project','local']` o CLAUDE.md da pasta é seguido (resposta terminou em BANANA);
  com `[]` não é. O tipo do SDK documenta que **omitir** carrega todas as fontes (igual à CLI). Com as fontes do usuário:
  33 servidores MCP (plugins/conectores da conta, a maioria `needs-auth`/`failed`), 108 comandos `/`, 67 skills,
  10 plugins; sem elas: 1 MCP (conector da conta), 55 comandos, 19 skills, 4 plugins. → o app deve carregar todas as
  fontes para se comportar como o VS Code.
- **Modelos (`supportedModels()`):** `default` (Default recommended), `opus` (Opus 5.5), `fable` (Fable 5.2),
  `sonnet` (Sonnet 5.5), `haiku` (Haiku 5.5) + ids completos de versões anteriores (Fable 5.1, Haiku 4.5, Sonnet 5,
  Opus 5, Fable 5, Opus 4.8/4.7/4.6, Sonnet 4.6). `supportsAutoMode: true` em quase todos (não no Haiku 4.5).
  `model: 'haiku'` virou `claude-haiku-5-5` no init.
- **Streaming:** `includePartialMessages: true` → mensagens `stream_event` (chaves `type, event, session_id,
  parent_tool_use_id, uuid, ttft_ms, thinking_display, api_message_id`); deltas de texto em
  `event.type === 'content_block_delta' && event.delta.type === 'text_delta'` (5–6 deltas numa frase curta).
- **Outras mensagens vistas:** `system/status`, `system/api_retry`, `system/commands_changed`, `rate_limit_event`.
- **`assistant`:** chaves `type, message, parent_tool_use_id, session_id, uuid, timestamp, request_id`;
  `message.model` traz o id real do modelo.
- **`result`:** `subtype: "success"`, `duration_ms` (~0,9–1,7 s), `usage` (com cache), `total_cost_usd` (estimativa,
  mesmo na assinatura), `modelUsage`, `permission_denials`, `num_turns`, `credential_expires_at`, `queued_turn_count`.
- Tempo até o `init`: ~0,9 s; primeira conversa completa em ~2,4 s.

## Task 4 — controles do chat

- **Estados da sessão** (`CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`): mensagens `system/session_state_changed` com
  `state` = `running` → `requires_action` (pedido de permissão/pergunta pendente) → `running` → `idle` (fim do turno).
  É o sinal direto para animar o bonequinho. Também aparecem `system/status` e `system/thinking_tokens`.
- **`canUseTool(toolName, input, options)`** — `options` traz `suggestions` (PermissionUpdate[]), `displayName`,
  `description`, `toolUseID`, `requestId`, às vezes `blockedPath` e `requiresUserInteraction: true` (perguntas/plano).
  - Write: `input = { file_path, content }`, sugestão `{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }`.
  - Bash: `input = { command, description }`, sugestões `addRules` com `destination: 'localSettings'` (gravaria regra no
    `.claude/settings.local.json` do projeto, como o "sempre permitir" do VS Code), `addDirectories` e `setMode`.
  - `{ behavior: 'allow', updatedInput }` executa; `{ behavior: 'deny', message }` vira `tool_result` com `is_error`
    e a mensagem, e o `result` lista a negação em `permission_denials`.
  - Com o prompt genérico "crie o arquivo…", o Haiku escolheu **Bash** (`printf > arquivo`) em vez de Write.
- **`AskUserQuestion`:** `input = { questions: [{ question, header, multiSelect, options: [{ label, description }] }] }`.
  Responder com `{ behavior: 'allow', updatedInput: { ...input, answers: { [question]: '<label>' } } }` — o Claude
  recebe a escolha ("Você escolheu verde").
- **Plano:** `setPermissionMode('plan')` funciona. O Claude Code **trocou o modelo para `claude-sonnet-5-5`** no modo
  Plano (sessão estava em Haiku), rodou um Bash só de leitura sem pedir permissão, e **gravou o plano em
  `~/.claude/plans/<nome>.md`** sem pedir permissão (comportamento padrão do Claude Code, igual ao VS Code).
  `ExitPlanMode` chega ao `canUseTool` com `input = { plan, planFilePath }`; negar com mensagem mantém tudo como
  estava. O arquivo de plano criado pelo teste foi apagado depois.
- **Modelo:** `setModel('sonnet')` no meio da sessão → próxima resposta com `message.model = claude-sonnet-5-5`,
  mesma `session_id`. A UI deve mostrar o modelo real por mensagem (o modo Plano pode trocá-lo).
- **Modo:** `setPermissionMode('acceptEdits')` → edição feita sem chamar `canUseTool`.
- **Parar:** `interrupt()` devolve `{ still_queued: [] }`; o turno termina com `result.subtype = error_during_execution`,
  `terminal_reason = aborted_streaming`; a próxima mensagem segue na mesma sessão normalmente.
- **Root:** `bypassPermissions` + `allowDangerouslySkipPermissions` falha na hora:
  `--dangerously-skip-permissions cannot be used with root/sudo privileges for security reasons`.
  → "Pular permissões" não aparece no seletor quando o serviço roda como root.
- Depois de `q.close()` não sobra processo `claude-agent-sdk` no servidor.

## Task 5 — conversas antigas (`/root/orbit-gabriel`)

- **Correção:** `/root/orbit-gabriel` **é uma worktree git** (branch `dev-gabriel`) do repositório
  um repositório em `/root`; o `.git` é um arquivo (`gitdir: …/worktrees/orbit-gabriel`), por isso a checagem
  `[ -d .git ]` de 2026-11-22 disse "não é git". O mesmo repositório tem outras worktrees, de outras pessoas.
- **`listSessions({ dir })` inclui as outras worktrees por padrão:** com `dir: '/root/orbit-gabriel'` vieram 50
  (limite) sessões, 19 de `/root/orbit-gabriel` e 31 de outra worktree (de outra pessoa). Com **`includeWorktrees: false`**
  vieram exatamente as **23** sessões de `/root/orbit-gabriel` (= 23 arquivos `.jsonl` na pasta de histórico).
  → a lista de importação da sala deve usar `includeWorktrees: false` (não mostrar conversas de outras pessoas).
- `includeProgrammatic: true` não acrescentou nada: as conversas do VS Code aparecem na lista padrão.
- Campos de `SDKSessionInfo`: `sessionId, summary, lastModified, fileSize, customTitle, firstPrompt, gitBranch, cwd,
  tag, createdAt, archived`. `customTitle` traz os nomes dados às conversas no VS Code.
- **Históricos grandes:** arquivos de 1,4 MB a **224 MB**. A importação precisa paginar (`getSessionMessages` tem
  `limit`/`offset`) e mostrar o fim da conversa primeiro.
- `getSessionMessages` (1,4 MB): 164 mensagens (52 `user`, 112 `assistant`) em 25 ms; chaves `type, uuid, session_id,
  message, parent_tool_use_id, parent_agent_id, timestamp, origin`. Prompts vindos do VS Code trazem tags de contexto
  da IDE (ex.: `<ide_opened_file>…`), que o chat do app deve esconder ou formatar.
- **Cópia (`resume` + `forkSession: true` + `persistSession: false`):** nova `session_id` (≠ original), resposta
  coerente com a conversa, nenhuma ferramenta usada (plano + `disallowedTools` de escrita/execução + `canUseTool`
  negando + `maxTurns: 1`), e **nenhum arquivo novo** na pasta de histórico.
- **Conferência:** 0 arquivos alterados em `/root/orbit-gabriel` desde o marcador, `HISTORY_OK` (todos os `.jsonl`
  originais idênticos) e 44 entradas na pasta de histórico antes e depois.
- Para o produto: conversas "continuadas" no app **devem** persistir (sem `persistSession: false`); a cópia sem
  persistência serve para perguntas rápidas sobre uma conversa sem criar histórico novo.

## Task 6 — mini-serviço, túnel, streaming, desconectar e retomar

- **Túnel:** `ssh.exe -N -L 127.0.0.1:<local>:127.0.0.1:<remota> -o ExitOnForwardFailure=yes` com o mesmo auxiliar de
  senha funciona (segunda conexão autenticada por senha, separada da que leu o `server.json`).
- **Serviço:** escuta só em `127.0.0.1:<porta aleatória>` (conferido com `ss -ltnH`), `server.json` com modo `600`,
  token de 256 bits comparado com `timingSafeEqual`. Sobrevive ao fim da sessão SSH que o iniciou (`setsid nohup`).
- **Armadilha no início em segundo plano:** `cd X && cmd >> log 2>&1 < /dev/null &` **trava a sessão SSH** — o bash
  põe a lista `cd && cmd` inteira num subshell em segundo plano, e esse subshell segura a saída do canal. Usar
  `cd X && (setsid nohup cmd >> log 2>&1 < /dev/null &)` ou `setsid -f`. O instalador da Fase 1 precisa disso.
- **Ponta a ponta** (prompt "Leia o hello.txt…", com uma chamada de Read no meio): primeiro evento
  (`session_state_changed: running`) ~0,3 s após o envio; primeiro delta de texto 1,75 s; resposta completa 1,9 s;
  32 eventos, sem buracos. O túnel não acrescenta atraso perceptível.
- **Volume de eventos:** resposta curta ≈ 32 eventos (a maioria `stream_event`); contar até ~600 ≈ 200 eventos.
  → No produto, guardar todos os deltas para sempre pesa; compactar o log do turno depois do `result`
  (manter mensagens finais, descartar deltas) é uma melhoria natural.
- **Desconectar e retomar:** cliente saiu no `seq` 91 (no meio da contagem); o servidor registrou
  `client disconnected` às 02:35:37.662 e `result success` às 02:35:39.687, sem cliente conectado; reconectando com
  `lastSeq = 91`, chegaram os eventos 92→204 contíguos até o `result` → `REPLAY_OK`.

## Revisão final — testes complementares (pasta de teste)

- **Retomar sem cópia:** `resume: <id>` → mesma `session_id`, contexto preservado ("PITANGA"), `permissionMode` das
  opções aplicado (`acceptEdits`); sem passar o modo, a sessão volta em `default`.
- **"Permitir nesta conversa":** `allow` + `updatedPermissions` (sugestões com `destination: 'session'`) para
  `touch spike-allow.txt` → a segunda execução idêntica não chamou `canUseTool`; nenhum `.claude/settings.local.json`
  criado. `echo …` é liberado automaticamente (não chega ao `canUseTool`); o Haiku às vezes acrescenta `&& ls -l …`
  ao comando pedido.
- **Lista de conversas criadas pelo SDK:** `listSessions({ dir: TEST_DIR, includeWorktrees: false })` → 15 com e sem
  `includeProgrammatic`.
- **Processos:** nenhum `node … .mjs` e nenhum processo com diretório em `~/.escritorio-ia` depois dos testes.
