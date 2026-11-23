# Fase 0 — Resultados do spike de validação

Data: 2026-11-22 · Servidor: `vps-API` (Ubuntu 24.04, x86_64) · Cliente: Windows 11
Plano: `docs/superpowers/plans/2026-11-22-fase0-spike.md` · Notas detalhadas: `spikes/fase0/FINDINGS.md`

**Conclusão:** o design se sustenta. Todas as suposições críticas foram confirmadas no servidor real, sem alterar o acesso à VPS e sem tocar em `/root/orbit-gabriel`. Sete pontos mudam ou detalham o design (seção 3).

## 1. Suposições testadas

| Suposição | Resultado | Evidência | Impacto no design |
|---|---|---|---|
| Auxiliar de senha com o `ssh.exe` do Windows | **Confirmado, com ressalva** | `SSH_ASKPASS=…\askpass.cmd` + `SSH_ASKPASS_REQUIRE=force` loga como root. Falhou com `CreateProcessW error 2` quando o `.cmd` estava num caminho com espaço/acento; funcionou em `%LOCALAPPDATA%\escritorio-ia-spike\`. | O auxiliar do app vai para uma pasta ASCII sem espaços (§3.1). |
| `known_hosts` próprio | Confirmado | `-o UserKnownHostsFile="C:/…/known_hosts"` (aspas + `/`) e `StrictHostKeyChecking=accept-new` gravaram a chave ed25519; as opções `-o` prevalecem sobre o `~/.ssh/config` (hash dele inalterado). | Como no design (§5.2). |
| Instalação do Node 24 | Confirmado | `v24.22.3` de `latest-v24.x`, conferido por SHA-256, em `~/.escritorio-ia/runtime/node/`; Node do sistema (v18) intocado. | Como no design. |
| Versões do SDK e do Claude Code | Confirmado | SDK `0.3.330` traz o binário nativo `@anthropic-ai/claude-agent-sdk-linux-x64/claude` = `2.1.330`. | Fixar SDK `0.3.330`; não depender de `claude` no PATH. |
| Reuso do login | Confirmado | `system/init.apiKeySource = "none"`, sem `ANTHROPIC_API_KEY`; `accountInfo().subscriptionType = "Claude Ultra"`. | Como no design; nenhuma chave de API. |
| `settingSources` e CLAUDE.md | Confirmado | Com `['user','project','local']` o CLAUDE.md da pasta é seguido; com `[]` não. Omitir = todas as fontes (igual à CLI). Fontes do usuário trazem 33 MCP, 108 comandos `/`, 67 skills, 10 plugins. | Carregar todas as fontes + preset `claude_code`. |
| `supportedModels()` | Confirmado | `default`, `opus` (Opus 5.5), `fable` (Fable 5.2), `sonnet` (Sonnet 5.5), `haiku` (Haiku 5.5) + ids antigos; `supportsAutoMode` em quase todos. | Seletor de modelo alimentado por essa lista. |
| Streaming | Confirmado | `includePartialMessages: true` → `stream_event` com `content_block_delta`/`text_delta`. | Como no design. |
| `canUseTool` — permitir e negar | Confirmado | `(toolName, input, { suggestions, displayName, description, toolUseID, requestId, blockedPath?, requiresUserInteraction? })`; `allow` + `updatedInput` executa; `deny` + `message` volta como `tool_result` com erro e entra em `permission_denials`. | Cartão de permissão usa `displayName`/`description`; ver "permitir sempre" (§3.4). |
| Respostas de `AskUserQuestion` | Confirmado | `input.questions[] = { question, header, multiSelect, options[{label, description}] }`; responder com `updatedInput.answers = { [question]: label }`. | Cartão de pergunta com opções. |
| `ExitPlanMode` | Confirmado | Chega com `{ plan, planFilePath }`; negar com mensagem mantém tudo. No modo Plano o Claude Code **trocou para Sonnet** e **gravou o plano em `~/.claude/plans/`** sem pedir (padrão dele). | Mostrar o modelo real por mensagem; cartão de aprovação de plano. |
| `setModel` | Confirmado | Haiku → `setModel('sonnet')` → `claude-sonnet-5-5` na mesma `session_id`. | Troca de modelo no meio da conversa. |
| `setPermissionMode` | Confirmado | `acceptEdits` editou sem chamar `canUseTool`; `plan` funcionou. | Seletor de modo. |
| `interrupt` | Confirmado | Retorna `{ still_queued: [] }`; turno termina com `error_during_execution` / `aborted_streaming`; a conversa continua. | Botão Parar. |
| `bypassPermissions` como root | **Recusado** | `--dangerously-skip-permissions cannot be used with root/sudo privileges for security reasons`. | "Pular permissões" não aparece quando o serviço roda como root. |
| Eventos `session_state` | Confirmado | `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` → `system/session_state_changed`: `running` → `requires_action` → `running` → `idle`. | Fonte principal do estado do bonequinho (§3.3). |
| `listSessions` e `includeProgrammatic` | Confirmado, com ressalva | Conversas do VS Code aparecem sem `includeProgrammatic`. **Sem `includeWorktrees: false` entram conversas de outras worktrees** (31 de `orbit-jonas`); com ele, exatamente as 23 de `orbit-gabriel`. | Lista da sala com `includeWorktrees: false` + paginação (§3.5). |
| `getSessionMessages` | Confirmado | 164 mensagens de um histórico de 1,4 MB em 25 ms; há históricos de até 224 MB; prompts do VS Code trazem tags `<ide_opened_file>`. | Carregar por partes (`limit`/`offset`), esconder tags da IDE. |
| Cópia com `persistSession: false` | Confirmado | Nova `session_id`, resposta coerente, nenhum arquivo novo; `/root/orbit-gabriel` e os `.jsonl` originais idênticos (hash). | Disponível para "perguntar sobre uma conversa" sem criar histórico. |
| Latência pelo túnel | Confirmado | Primeiro evento ~0,3 s após o envio; primeiro texto 1,75 s (após um Read); resposta curta completa ~1,8–1,9 s. | Túnel não pesa. |
| Retomada por `seq` | Confirmado | Cliente saiu no `seq` 91; o turno terminou 2 s depois sem cliente; reconectando com `lastSeq = 91` vieram 92→204 contíguos (`REPLAY_OK`). | Como no design. |
| Sobrevivência ao fim do SSH | Confirmado, com ressalva | `setsid nohup` sobrevive ao fim da sessão. `cd X && cmd … &` trava a sessão SSH (subshell segura o canal). | Bootstrap com `(setsid nohup … &)` ou `setsid -f` (§3.2). |

## 2. O que ficou no servidor

| Caminho | Tamanho | O que é |
|---|---|---|
| `~/.escritorio-ia/runtime/` | 208 MB | Node v24.22.3 próprio (reaproveitável pelo serviço da Fase 1) |
| `~/.escritorio-ia/spike/` | 429 MB | Scripts do spike, `node_modules` (SDK + binário do Claude Code), `server.json`, `server.log`, `state/` |
| `~/.escritorio-ia/tmp/` | 4 KB | vazio |
| `/root/escritorio-ia-teste/` | 12 KB | pasta de teste (`CLAUDE.md`, `hello.txt`) |
| `~/.claude/projects/-root-escritorio-ia-teste/` | 3,4 MB | 13 conversas de teste gravadas pelo próprio Claude Code |

Nada mais foi alterado: nenhum processo do spike ficou rodando; o plano gravado em `~/.claude/plans/` pelo teste do modo Plano e o arquivo `criado-pelo-spike.txt` foram apagados. No Windows ficaram `%LOCALAPPDATA%\escritorio-ia-spike\` (auxiliar de senha, sem a senha) e `spikes/fase0/.state/known_hosts` (fora do git).

## 3. Mudanças propostas no design

1. **§5.2 Senha — auxiliar em caminho ASCII.** O `ssh.exe` do Windows não executa `SSH_ASKPASS` de caminho com espaço ou acento. O app instala o auxiliar em `%LOCALAPPDATA%\escritorio-ia\askpass\` e passa a senha ao processo `ssh` só pelo ambiente (variável lida pelo auxiliar) — mecanismo provado no spike.
2. **§5.2 Bootstrap — iniciar o serviço sem prender a sessão.** Usar `(setsid nohup node … >> log 2>&1 < /dev/null &)` ou `setsid -f`; a forma `cd X && cmd &` trava a conexão até o tempo limite.
3. **§5.1/§7 Estados — usar `session_state_changed`.** `running` = trabalhando; `requires_action` = esperando o usuário (distinguir permissão × pergunta × plano pelo `toolName` do `canUseTool` pendente: `AskUserQuestion`, `ExitPlanMode` ou outro); `idle` após `result` = terminou; `result` com `is_error` = erro.
4. **§5.1/§9 Permissões — dois botões de "permitir".** As sugestões do SDK para Bash gravam regra em `.claude/settings.local.json` do projeto (`destination: 'localSettings'`), igual ao "sempre permitir" do VS Code. O cartão oferece **Permitir**, **Permitir nesta conversa** (sugestões reescritas para `destination: 'session'`) e **Sempre neste projeto** (sugestões originais), além de **Negar** com motivo. "Pular permissões" fica oculto quando o serviço roda como root.
5. **§5.1/§6 fluxo 8 — conversas antigas.** `listSessions({ dir, includeWorktrees: false })` (sem isso aparecem conversas de outras pessoas das worktrees vizinhas), com paginação; históricos grandes carregados do fim para o começo com `getSessionMessages({ limit, offset })`; tags de contexto da IDE (`<ide_opened_file>`…) escondidas ou mostradas como etiqueta.
6. **§5.1 Log de eventos — compactar deltas.** Uma resposta longa gera ~200 eventos; depois do `result`, o serviço pode descartar os `stream_event` do turno e manter só as mensagens finais.
7. **§5.4 Chat — mostrar o modelo real por mensagem.** O modo Plano pode trocar o modelo sozinho (Haiku → Sonnet); o seletor mostra o modelo escolhido e cada resposta mostra o que de fato respondeu.

Já aplicado durante o spike: correção de que `/root/orbit-gabriel` é uma **worktree git** (branch `dev-gabriel`) de um repositório com worktrees de outras pessoas (§3, §8, §9 do design).
