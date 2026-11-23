# Spike da Fase 0 (código descartável)

Validação técnica do design no servidor `vps-API`, conforme
`docs/superpowers/plans/2026-11-22-fase0-spike.md`.

## Regras

- A senha SSH entra **só** pela variável de ambiente `ESCRITORIO_SSH_PW`, no processo
  que roda o comando. Nunca em arquivo, commit, log ou linha de comando enviada ao servidor.
- No servidor, os scripts só escrevem em `~/.escritorio-ia/` e `/root/escritorio-ia-teste`.
- `/root/orbit-gabriel`: só leitura (listar e ler conversas, continuar uma cópia em modo Plano).
- Nada no acesso à VPS é alterado (sshd, usuários, senhas, `~/.ssh/config`).

## Comandos

```bash
cd spikes/fase0/local && npm install          # uma vez (dependência ws)
node spikes/fase0/local/ssh.mjs "<comando remoto>"
node spikes/fase0/local/ssh.mjs --node <script.mjs> [args...]   # roda com o Node próprio no servidor
node spikes/fase0/local/deploy.mjs            # envia spikes/fase0/remote/ e roda install.sh
node spikes/fase0/local/client.mjs --prompt "<texto>" [--approve] [--detach-after-ms N] [--from-seq N] [--no-prompt]
```
