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
