# Fase 0 — Resultados do spike de validação

Data: 2026-11-22 · Servidor: `vps-API` (Ubuntu 24.04, x86_64) · Cliente: Windows 11
Plano: `docs/superpowers/plans/2026-11-22-fase0-spike.md` · Notas detalhadas: `spikes/fase0/FINDINGS.md`

**Conclusão:** o design se sustenta. As suposições críticas foram confirmadas no servidor real — inclusive, depois da revisão final, a retomada de conversa salva e o "permitir nesta conversa" —, sem alterar o acesso à VPS e sem alterar arquivos ou históricos de `/root/orbit-gabriel`. Sete pontos mudam ou detalham o design (seção 4), e a revisão deixou requisitos para a Fase 1 (seção 5).

## 1. Suposições testadas

| Suposição | Resultado | Evidência | Impacto no design |
|---|---|---|---|
| Auxiliar de senha com o `ssh.exe` do Windows | **Confirmado, com ressalva** | `SSH_ASKPASS=…\askpass.cmd` + `SSH_ASKPASS_REQUIRE=force` loga como root. Falhou com `CreateProcessW error 2` quando o `.cmd` estava num caminho com espaço/acento; funcionou em `%LOCALAPPDATA%\escritorio-ia-spike\`. | O auxiliar do app vai para uma pasta ASCII sem espaços (§4.1). |
| `known_hosts` próprio | Confirmado | `-o UserKnownHostsFile="C:/…/known_hosts"` (aspas + `/`) e `StrictHostKeyChecking=accept-new` gravaram a chave ed25519; as opções `-o` prevalecem sobre o `~/.ssh/config` (hash dele inalterado). | Como no design (§5.2). |
| Instalação do Node 24 | Confirmado | `v24.22.3` de `latest-v24.x`, conferido por SHA-256, em `~/.escritorio-ia/runtime/node/`; Node do sistema (v18) intocado. | Como no design. |
| Versões do SDK e do Claude Code | Confirmado | SDK `0.3.330` traz o binário nativo `@anthropic-ai/claude-agent-sdk-linux-x64/claude` = `2.1.330`. | Fixar SDK `0.3.330`; não depender de `claude` no PATH. |
| Reuso do login | Confirmado | `system/init.apiKeySource = "none"`, sem `ANTHROPIC_API_KEY`; `accountInfo().subscriptionType = "Claude Ultra"`. | Como no design; nenhuma chave de API. |
| `settingSources` e CLAUDE.md | Confirmado | Com `['user','project','local']` o CLAUDE.md da pasta é seguido; com `[]` não. Omitir = todas as fontes (igual à CLI). Fontes do usuário trazem 33 MCP, 108 comandos `/`, 67 skills, 10 plugins. | Carregar todas as fontes + preset `claude_code`. |
| `supportedModels()` | Confirmado | `default`, `opus` (Opus 5.5), `fable` (Fable 5.2), `sonnet` (Sonnet 5.5), `haiku` (Haiku 5.5) + ids antigos; `supportsAutoMode` em quase todos. | Seletor de modelo alimentado por essa lista. |
| Streaming | Confirmado | `includePartialMessages: true` → `stream_event` com `content_block_delta`/`text_delta`. | Como no design. |
| `canUseTool` — permitir e negar | Confirmado | `(toolName, input, { suggestions, displayName, description, toolUseID, requestId, blockedPath?, requiresUserInteraction? })`; `allow` + `updatedInput` executa; `deny` + `message` volta como `tool_result` com erro e entra em `permission_denials`. | Cartão de permissão usa `displayName`/`description`; ver "permitir sempre" (§4.4). |
| Respostas de `AskUserQuestion` | Confirmado | `input.questions[] = { question, header, multiSelect, options[{label, description}] }`; responder com `updatedInput.answers = { [question]: label }`. | Cartão de pergunta com opções. |
| `ExitPlanMode` | Confirmado | Chega com `{ plan, planFilePath }`; negar com mensagem mantém tudo. No modo Plano o Claude Code **trocou para Sonnet** e **gravou o plano em `~/.claude/plans/`** sem pedir (padrão dele). | Mostrar o modelo real por mensagem; cartão de aprovação de plano. |
| `setModel` | Confirmado | Haiku → `setModel('sonnet')` → `claude-sonnet-5-5` na mesma `session_id`. | Troca de modelo no meio da conversa. |
| `setPermissionMode` | Confirmado | `acceptEdits` editou sem chamar `canUseTool`; `plan` funcionou. | Seletor de modo. |
| `interrupt` | Confirmado | Retorna `{ still_queued: [] }`; turno termina com `error_during_execution` / `aborted_streaming`; a conversa continua. | Botão Parar. |
| `bypassPermissions` como root | **Recusado** | `--dangerously-skip-permissions cannot be used with root/sudo privileges for security reasons`. | "Pular permissões" não aparece quando o serviço roda como root. |
| Eventos `session_state` | Confirmado | `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` → `system/session_state_changed`: `running` → `requires_action` → `running` → `idle`. | Fonte principal do estado do bonequinho (§4.3). |
| `listSessions` e `includeProgrammatic` | Confirmado, com ressalva | Conversas do VS Code aparecem sem `includeProgrammatic`. **Sem `includeWorktrees: false` entram conversas de outras worktrees** (31 de outra worktree do mesmo repositório, de outra pessoa); com ele, exatamente as 23 de `orbit-gabriel`. | Lista da sala com `includeWorktrees: false` + paginação (§4.5). |
| `getSessionMessages` | Confirmado | 164 mensagens de um histórico de 1,4 MB em 25 ms; há históricos de até 224 MB; prompts do VS Code trazem tags `<ide_opened_file>`. | Carregar por partes (`limit`/`offset`), esconder tags da IDE. |
| Cópia com `persistSession: false` | Confirmado | Nova `session_id`, resposta coerente, nenhum arquivo novo; `/root/orbit-gabriel` e os `.jsonl` originais idênticos (hash). | Disponível para "perguntar sobre uma conversa" sem criar histórico. |
| Latência pelo túnel | Confirmado | Primeiro evento ~0,3 s após o envio; primeiro texto 1,75 s (após um Read); resposta curta completa ~1,8–1,9 s. | Túnel não pesa. |
| Retomada por `seq` | Confirmado | Cliente saiu no `seq` 91; o turno terminou 2 s depois sem cliente; reconectando com `lastSeq = 91` vieram 92→204 contíguos (`REPLAY_OK`). | Como no design. |
| Sobrevivência ao fim do SSH | Confirmado, com ressalva | `setsid nohup` sobrevive ao fim da sessão. `cd X && cmd … &` trava a sessão SSH (subshell segura o canal). | Bootstrap com `(setsid nohup … &)` ou `setsid -f` — recomendação ainda não testada (§4.2). |
| Retomar conversa salva (sem cópia) | Confirmado (revisão final) | `resume: <id>` manteve a mesma `session_id` e o contexto (lembrou "PITANGA"); `permissionMode: 'acceptEdits'` nas opções foi aplicado; sem ele, voltou para `default`. | Sono/despertar e "continuar conversa importada" como no design, reaplicando o modo. |
| "Permitir nesta conversa" | Confirmado (revisão final) | `allow` + `updatedPermissions` = sugestões com `destination: 'session'`: o mesmo comando (`touch` na pasta de teste) não pediu permissão de novo, e nenhum `.claude/settings.local.json` foi criado. `echo` nem chega ao `canUseTool` (é liberado automaticamente). | Botão "Permitir nesta conversa" viável (§4.4). |
| Conversas criadas pelo SDK na lista | Confirmado (revisão final) | `listSessions({ dir: <pasta de teste>, includeWorktrees: false })` → 15 com e sem `includeProgrammatic`. | Conversas criadas pelo app aparecem na lista da sala sem opção extra. |

## 2. O que ficou no servidor

| Caminho | Tamanho | O que é |
|---|---|---|
| `~/.escritorio-ia/runtime/` | 208 MB | Node v24.22.3 próprio (reaproveitável pelo serviço da Fase 1) |
| `~/.escritorio-ia/spike/` | 429 MB | Scripts do spike, `node_modules` (SDK + binário do Claude Code), `server.json`, `server.log`, `state/` |
| `~/.escritorio-ia/tmp/` | 4 KB | vazio |
| `/root/escritorio-ia-teste/` | 12 KB | pasta de teste (`CLAUDE.md`, `hello.txt`) |
| `~/.claude/projects/-root-escritorio-ia-teste/` | ~3,5 MB | conversas de teste gravadas pelo próprio Claude Code |

Em `/root/orbit-gabriel` nenhum arquivo mudou e os históricos originais ficaram idênticos (hash). Como em qualquer uso do Claude Code, o estado dele em `~/.claude` (por exemplo `~/.claude.json` e o histórico da pasta de teste) foi atualizado a cada conversa; no teste da cópia, os hooks e servidores MCP configurados para o projeto foram carregados, como aconteceria no VS Code. Nenhum processo do spike ficou rodando (conferido também com `pgrep -af 'node .*\.mjs'` e pelo diretório de trabalho dos processos). O plano gravado em `~/.claude/plans/` pelo teste do modo Plano e os arquivos de teste `criado-pelo-spike.txt` e `spike-allow.txt` foram apagados. No Windows ficaram `%LOCALAPPDATA%\escritorio-ia-spike\` (auxiliar de senha, sem a senha) e `spikes/fase0/.state/known_hosts` (fora do git).

## 3. Nota de segurança

A senha de root aparece no histórico local desta conversa do Claude Code (na mensagem em que foi enviada e nos comandos que exportaram `ESCRITORIO_SSH_PW`), em `%USERPROFILE%\.claude\projects\…` no Windows. Ela não está no repositório, nos logs do spike nem no servidor. Recomendação: trocar a senha de root quando for possível combinar com as outras pessoas que usam a VPS, ou apagar o histórico desta conversa ao final. No app, a senha fica só na memória (e, se o usuário marcar "lembrar", criptografada pelo Windows).

## 4. Mudanças propostas no design

1. **§5.2 Senha — auxiliar em caminho ASCII.** O `ssh.exe` do Windows não executa `SSH_ASKPASS` de caminho com espaço ou acento. O app instala o auxiliar em `%LOCALAPPDATA%\escritorio-ia\askpass\` e passa a senha ao processo `ssh` só pelo ambiente (variável lida pelo auxiliar) — mecanismo provado no spike.
2. **§5.2 Bootstrap — iniciar o serviço sem prender a sessão.** Usar `(setsid nohup node … >> log 2>&1 < /dev/null &)` ou `setsid -f`; a forma `cd X && cmd &` trava a conexão até o tempo limite. *(Recomendação ainda não testada — validar no instalador da Fase 1.)*
3. **§5.1/§7 Estados — usar `session_state_changed`.** `running` = trabalhando; `requires_action` = esperando o usuário (distinguir permissão × pergunta × plano pelo `toolName` do `canUseTool` pendente: `AskUserQuestion`, `ExitPlanMode` ou outro); `idle` após `result` = terminou; `result` com `is_error` = erro.
4. **§5.1/§9 Permissões — dois botões de "permitir".** As sugestões do SDK para Bash gravam regra em `.claude/settings.local.json` do projeto (`destination: 'localSettings'`), igual ao "sempre permitir" do VS Code. O cartão oferece **Permitir**, **Permitir nesta conversa** (sugestões reescritas para `destination: 'session'` — testado) e **Sempre neste projeto** (sugestões originais — mesmo mecanismo, não testado para não gravar regra num projeto real), além de **Negar** com motivo. "Pular permissões" fica oculto quando o serviço roda como root.
5. **§5.1/§6 fluxo 8 — conversas antigas.** `listSessions({ dir, includeWorktrees: false })` (sem isso aparecem conversas de outras pessoas das worktrees vizinhas), com paginação; históricos grandes carregados do fim para o começo com `getSessionMessages({ limit, offset })`; tags de contexto da IDE (`<ide_opened_file>`…) escondidas ou mostradas como etiqueta.
6. **§5.1 Log de eventos — compactar deltas.** Uma resposta longa gera ~200 eventos; depois do `result`, o serviço pode descartar os `stream_event` do turno e manter só as mensagens finais.
7. **§5.4 Chat — mostrar o modelo real por mensagem.** O modo Plano pode trocar o modelo sozinho (Haiku → Sonnet); o seletor mostra o modelo escolhido e cada resposta mostra o que de fato respondeu.

Já aplicado durante o spike: correção de que `/root/orbit-gabriel` é uma **worktree git** (branch `dev-gabriel`) de um repositório com worktrees de outras pessoas (§3, §8, §9 do design).

## 5. Requisitos herdados da revisão final (para os planos da Fase 1)

- **Auxiliar de senha:** passar `-o PreferredAuthentications=password -o KbdInteractiveAuthentication=no` e fazer o
  auxiliar conferir o texto do pedido (só responder a pedido de senha do host esperado) — senão uma senha errada pode
  custar mais de uma tentativa via keyboard-interactive.
- **Túnel local:** encerrar o `ssh.exe -N` em qualquer falha (try/finally); não deixar túnel autenticado órfão.
- **Serviço — antes da autenticação:** comparar o token sem lançar exceção (comparar bytes, não tamanho de string),
  tratar `ws.on('error')`, tempo limite para o `hello`, `maxPayload` pequeno — qualquer processo local da VPS
  compartilhada alcança a porta de loopback.
- **Serviço — arquivos:** gravar `server.json` em arquivo temporário com `0600` e renomear (o `mode` do `writeFile`
  não vale para arquivo que já existe).
- **Protocolo:** registrar a resolução de cada pedido como evento (senão um cliente que reconecta revê um pedido já
  respondido); respeitar o `signal` do `canUseTool` (pedido cancelado depois de Parar); log de eventos em disco para
  retomar depois de reinício do serviço.
- **Instalação:** enviar lockfile e usar `npm ci --ignore-scripts` (sem scripts de instalação como root na VPS).
- **Limpeza:** checagem de processos órfãos ampla (qualquer `node` do app e processos com diretório em
  `~/.escritorio-ia`), não só por nome de arquivo.

## 6. Fase 1 · Plano 1 — smoke do serviço no servidor real (2026-11-23)

Serviço `0.1.0+f96c00e9` publicado em `~/.escritorio-ia/service/app` com `npm ci --omit=dev --ignore-scripts` e o Node próprio.

| Verificação | Resultado |
|---|---|
| Início em segundo plano | `start` voltou em 2 s (forma `(setsid nohup … &)`); `state.json` com `pid` e `activeTurns: 0` |
| `host.info` | `isRoot: true`, SDK `0.3.330`, assinatura `Claude Ultra`, modos `default/acceptEdits/plan/auto` (sem "pular permissões"), 14 modelos |
| `fs.listDirs /root` | lista `escritorio-ia-teste` e `orbit-gabriel` |
| `sessions.list /root/orbit-gabriel` | 20 na primeira página, `hasMore: true` (23 no total), só leitura |
| Permissão | `working → request → waiting → request_resolved (allowed) → working → turn_end success`; `smoke.txt` = `ok` |
| Troca de modelo | resposta seguinte com `model: claude-sonnet-5-5` |
| Duas mensagens ao mesmo tempo | as duas concluídas; agente termina `idle` (confirma o fim de atividade pelo `idle` do SDK) |
| Parar | aviso `interrupted`, `turn_end` `error_during_execution`, agente `idle` |
| Reinício do serviço | `stop` seguro (processo vivo e de fato o serviço), novo `pid`; agente `sleeping`; a próxima mensagem retomou a sessão e respondeu `smoke.txt` |
| Limpeza | agente fechado, serviço parado, `smoke.txt` apagado, 0 processos do serviço e do Claude |

Observações:
- Rodando as ferramentas pelo Git Bash, o MSYS converte argumentos que parecem caminhos (`/root` → `C:/Program Files/Git/root`); usar `MSYS_NO_PATHCONV=1`. O app não é afetado.
- A retomada por cursor pela ferramenta `watch` ficou para o teste de queda do Plano 2 (o `watch` só termina com Ctrl+C); ela está coberta pelos testes automáticos e pelo spike.
- `approve_plan` com troca de modo depois do plano não foi exercitado pela linha de comando; fica para o aceite com o app.
- `host.info.claudeCodeVersion` ainda vem `null`.

## 7. Fase 1 · Plano 2 — conexão no servidor real (2026-11-23)

Ferramenta `node tools/connect.mjs vps-API <comando>`, que usa o pacote `@escritorio-ia/connection` (`HostConnection`) do mesmo jeito que o app vai usar. A senha entrou só pelo ambiente, sem ser lembrada. A pasta de teste foi `/root/escritorio-ia-teste`.

| Verificação | Resultado |
|---|---|
| Atualização feita pela conexão (`0.1.0+f96c00e9` → `0.1.0+2bea50f4`) | `connecting → installing → tunneling → connected`. `host.info`: `isRoot: true`, SDK `0.3.330`, assinatura Claude Ultra, 14 modelos, modos `default/acceptEdits/plan/auto` |
| Conversa (Haiku) | `turn_end` `success`, resposta começando com `ok` |
| Queda do túnel no meio da resposta (o processo `ssh.exe` do túnel foi encerrado) | `reconnecting → connecting → tunneling → connected`: `RECONNECTS 1`, `GAPS 0`, `DUPLICATES 0` e turno `success` |
| Parar o serviço | `parado`, e na segunda chamada `nada_a_parar`, com 0 processos nossos no servidor |
| Iniciar sem atualizar (`--start-only`) | conectou, e a trava da instalação estava livre (a da instalação anterior tinha sido liberada) |
| Atualizar com o serviço rodando (versão forçada só no pacote local) | o instalador achou o serviço pelo executável e mandou TERM ("encerrado" no log). Só depois trocou `app` → `app.old` e iniciou o novo. Ficou 1 processo do serviço |
| Estado final | `0.1.0+2bea50f4` instalada, serviço parado, 0 processos nossos |

Conferências feitas só com leitura, com o serviço rodando:
- **Processo:** `node service.mjs` na pasta do app, com executável `~/.escritorio-ia/runtime/node/bin/node` e umask `0022`, a de quem chamou.
- **Permissões:** `service/` e `app/` com 700. `server.json`, `state.json` e `install.lock` com 600. O cache do npm (700) fica em `~/.escritorio-ia/npm-cache`, e o log do `npm ci` ficou lá.
- Não apareceu nenhum `nohup.out`.

**Achado corrigido no teste.** No Node 24 o `/proc/<pid>/comm` do serviço é `MainThread`, não `node`, por isso a varredura do instalador e a parada da ferramenta nunca achavam o serviço. As duas passaram a reconhecê-lo assim:
- o executável é o Node privado: `readlink /proc/<pid>/exe` aponta para dentro de `~/.escritorio-ia/runtime/`;
- a pasta é a do app;
- o argv é exatamente `node service.mjs`.

Nada errado chegou a acontecer, porque não havia serviço antigo rodando na primeira instalação.

Observações:
- Cada conversa, e também a consulta de modelos do `host.info`, inicia o Claude Code como root. Ele carrega os servidores MCP configurados no `~/.claude` do root, via `npx`, como acontece no VS Code. Isso grava logs em `~/.npm/_logs`, que não vêm dos nossos scripts.
- A primeira conexão usou o `known_hosts` próprio da ferramenta, já com a chave do servidor registrada na Fase 0.
- O que ficou em `~/.escritorio-ia`:
  - `runtime/` (Node);
  - `service/app`, `service/app.old`, `service/data` (agentes de teste, fechados) e `service/logs`;
  - `npm-cache/` (178 MB) e `install.lock`;
  - `spike/` (429 MB), que é da Fase 0 e pode ser apagada.
- O que ficou no Windows: `%LOCALAPPDATA%\escritorio-ia\askpass\` (o auxiliar, sem a senha) e `%LOCALAPPDATA%\escritorio-ia\cli\` (`known_hosts` e o pacote).

## 8. Fase 1 — aceite (2026-11-23)

O aceite rodou com o app empacotado (`app/release/win-unpacked`), com a janela escondida e controlado por `node tools/acceptance/run.mjs` (Playwright) contra o `vps-API`. Os dados do app ficaram numa pasta temporária e o `known_hosts` partiu da chave registrada na Fase 0. A senha só foi digitada no diálogo, sem "lembrar". Os agentes trabalharam em `/root/escritorio-ia-teste`.

| Critério | Resultado |
|---|---|
| 1. Conectar com senha | `conectado` em 17 s. O diálogo pediu a senha e nenhuma tentativa sem senha foi feita |
| 2. Salas | `teste` (`/root/escritorio-ia-teste`) e `orbit` (`/root/orbit-gabriel`) no painel |
| 3. Agentes e tarefa com arquivo | Dois personagens. Cartão de permissão do `Write` → `Permitir` → cartão com diff → turno concluído. O arquivo tinha `ok` |
| 4. Modelo e modo | Cabeçalho com `Sonnet 5.5` e modo `Plano` |
| 5. Aviso com o chat fechado | O app pediu o aviso do Windows, mas **as notificações do Windows estão desligadas neste PC** (configuração global), então o Windows recusou. Correção: quando o aviso não aparece, o ícone pisca na barra de tarefas. Na segunda rodada apareceu `FLASH` para a permissão e para o fim do turno. `Negar` não gravou nada |
| 6. Fechar e reabrir | O app fechou no meio da resposta e, ao reabrir, pediu a senha de novo. Apareceu `Enquanto você estava fora: 1 terminou, 1 espera você.` e o histórico veio completo, de 1 a 300 em ordem |
| 7. Conversa antiga em cópia | Em `orbit`, foi escolhida a mais recente com menos de 5 MB (2,1 MB, de 97 min atrás; o padrão foi `Continuar`, por ter mais de 10 min). A conversa foi aberta como **cópia**, no modo `Plano`, e respondeu sem nenhum pedido de permissão. Nenhum arquivo de `/root/orbit-gabriel` ficou mais novo que a referência criada antes do teste (`find -newer` → 0) |
| 8. Queda da conexão | Foi encerrado só o `ssh.exe` do túnel do app (os do VS Code ficaram intactos). Sequência: `reconectando` → `conectado`, sem pedir senha, e a resposta veio completa, de 1 a 200 |
| Limpeza | Agentes de teste fechados, arquivos de teste apagados (a pasta voltou a `CLAUDE.md` e `hello.txt`), serviço parado e nenhum processo nosso no servidor |

Primeira rodada: 8 de 9 passos (falhou o aviso). Segunda rodada, só os passos 1, 2, 3, 5 e 9, depois do fallback: 5 de 5.

Observações:
- Num comando manual de preparação, o controlador apontou para um auxiliar de senha que ainda não existia. O `ssh` não conseguiu iniciá-lo e o servidor recusou a conexão, o que provavelmente gerou **uma** tentativa de login com falha no `vps-API`. A partir daí, cada comando manual passou a conferir antes que o auxiliar existe.
- O portátil cria um atalho `Escritorio de IAs` no Menu Iniciar na primeira execução, para o Windows associar o app aos avisos quando as notificações forem ligadas.
- Ao reabrir o chat no meio de uma resposta longa, a bolha mostra só o texto que chega a partir daí até o bloco terminar; depois aparece o texto completo. Essa limitação foi aceita (ver decisões do Plano 4).
