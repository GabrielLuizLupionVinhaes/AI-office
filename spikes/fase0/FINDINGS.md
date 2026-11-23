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
