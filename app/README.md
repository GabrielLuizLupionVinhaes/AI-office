# Escritório de IAs (app)

Aplicativo desktop (Electron) que mostra, em um escritório em pixel art, os agentes de IA que rodam nos seus servidores.
Ele conecta por SSH (usa o `~/.ssh/config`), não lê nem altera o `~/.claude` do Windows.

## Rodar em desenvolvimento

```
npm install
npm run dev -w @escritorio-ia/app
```

O comando gera `app/dist/` (`node app/scripts/build.mjs`) e abre o Electron. O equivalente manual é
`node app/scripts/build.mjs` seguido de `npx electron app`.

Em um terminal do VS Code a variável `ELECTRON_RUN_AS_NODE` costuma estar definida, e então o Electron roda como Node, sem
janela. O `npm run dev` já a remove; ao chamar `npx electron app` à mão, remova-a antes (`env -u ELECTRON_RUN_AS_NODE ...`
no Git Bash, `Remove-Item Env:ELECTRON_RUN_AS_NODE` no PowerShell).

Verificação sem janela na tela (sobe tudo, confere e sai sozinha): `npx electron app --smoke`.

## Gerar o executável portátil

```
npm run dist -w @escritorio-ia/app
```

Saída: `app/release/Escritorio de IAs <versão>.exe` (Windows x64, um único arquivo, sem instalador). A cada abertura o
portátil se descompacta numa pasta temporária; isso é normal. O executável não é assinado, então o SmartScreen pode avisar
na primeira vez.

## Onde ficam os dados

- `%APPDATA%\escritorio-ia\`: `office\`, `hosts.json`, `rooms.json`, `agents-ui.json`, `passwords.json`, `known_hosts` e
  `electron\` (perfil do Chromium).
- `%LOCALAPPDATA%\escritorio-ia\askpass\`: auxiliar de senha do SSH.

Apagar a pasta do `%APPDATA%` volta o app ao estado inicial (senhas lembradas incluídas).

## Créditos

O escritório é baseado no [Pixel Agents](https://github.com/pablodelucca/pixel-agents), licença MIT. A licença está em
[`vendor/pixel-agents/LICENSE`](../vendor/pixel-agents/LICENSE).
