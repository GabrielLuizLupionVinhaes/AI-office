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
