# Fase 1 · Plano 2 — Conexão no Windows: Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar o pacote `@escritorio-ia/connection`, que, a partir do Windows, conecta a um servidor pelo `ssh.exe` com senha, instala/atualiza/inicia o serviço do Plano 1, abre o túnel, mantém a conexão viva e expõe um cliente do protocolo pronto para o app Electron (Plano 3).

**Architecture:** Módulos pequenos com dependências injetadas (processo, rede, criptografia), para testar sem servidor real:
- leitor do `~/.ssh/config`;
- auxiliar de senha (`SSH_ASKPASS`) instalado em pasta ASCII;
- executor do `ssh.exe` com classificação de erros;
- cofre de senhas (memória + "lembrar" criptografado);
- scripts remotos de status, instalação e início;
- gerente do túnel com reconexão;
- cliente WebSocket do protocolo com cursores;
- o orquestrador `HostConnection`, uma máquina de estados por servidor.

Testes usam processos e rede falsos, e um teste de integração sobe o serviço real do Plano 1 em processo com o `FakeSdk`.

**Tech Stack:** Node 24, TypeScript 5.9.3, vitest 4.1.12, ws 8.23.0, `@escritorio-ia/protocol` e `@escritorio-ia/service` (workspace), Windows OpenSSH (`C:\Windows\System32\OpenSSH\ssh.exe`), `tar.exe` do Windows.

**Spec:** `docs/superpowers/specs/2026-11-22-escritorio-virtual-design.md` (§5.2, §5.5, §6 fluxos 1 e 10, §9 Fase 1) e `docs/superpowers/spikes/2026-11-22-fase0-resultados.md` (seções 1, 4.1, 4.2 e 5).

## Global Constraints

- **Versões e módulos:** as mesmas do Plano 1 (typescript `5.9.3`, vitest `4.1.12`, ws `8.23.0`, @types/node `24.19.2`, sem `^`); ESM; TypeScript `strict`.
- **Nada no acesso à VPS pode ser alterado:** nem sshd, `authorized_keys`, usuários e senhas no servidor, nem o `~/.ssh/config` do usuário. O pacote só lê o config.
- **`ssh.exe`:** `C:\Windows\System32\OpenSSH\ssh.exe`, sempre com:
  ```
  -o NumberOfPasswordPrompts=1 -o PreferredAuthentications=publickey,password
  -o KbdInteractiveAuthentication=no -o ConnectTimeout=15 -o ServerAliveInterval=15
  -o ServerAliveCountMax=3 -o StrictHostKeyChecking=accept-new
  -o UserKnownHostsFile="<known_hosts do app, com />"
  ```
  O ambiente do processo leva `SSH_ASKPASS=<askpass.cmd>`, `SSH_ASKPASS_REQUIRE=force`, `DISPLAY=localhost:0` e, só quando há senha, `ESCRITORIO_SSH_PW=<senha>`.
- **Auxiliar de senha:**
  - fica numa pasta com caminho ASCII sem espaços — padrão `%LOCALAPPDATA%\escritorio-ia\askpass\`; qualquer outro caminho é recusado com erro;
  - só responde a um pedido cujo texto contenha `password` (sem diferenciar maiúsculas); qualquer outro pedido sai com código 1;
  - imprime exatamente `<senha>\n`.
- **Nunca insistir com senha errada:** uma falha `auth_failed` descarta a senha da memória (e da lembrada), interrompe toda tentativa automática daquele servidor e põe o estado em `auth_required`.
- **Túnel:** `-N -L 127.0.0.1:<porta local livre>:127.0.0.1:<porta remota> -o ExitOnForwardFailure=yes`. Todo caminho de erro encerra o processo `ssh.exe` do túnel (`try/finally`). Reconexão com espera de 1000, 2000, 5000, 10000 e 30000 ms (repete 30000).
- **Senha guardada:**
  - só na memória por padrão;
  - "lembrar" grava em `<appData>/passwords.json` o texto cifrado (base64) por uma função injetada (no app: `safeStorage` do Electron), nunca o texto puro;
  - logs nunca mostram a senha.
- **Pastas no servidor:**
  - `~/.escritorio-ia/runtime/node/` — Node `v24.22.3` de `https://nodejs.org/dist/v24.22.3/`, conferido contra o `SHASUMS256.txt` da mesma pasta;
  - `~/.escritorio-ia/service/app/` — serviço do Plano 1, instalado com `npm ci --omit=dev --ignore-scripts`;
  - `~/.escritorio-ia/service/{server.json,state.json,logs/}`.
- **Início do serviço:**
  ```
  cd ~/.escritorio-ia/service/app && (PATH="$HOME/.escritorio-ia/runtime/node/bin:$PATH" setsid nohup node service.mjs >> ../logs/service.log 2>&1 < /dev/null &)
  ```
- **Requisitos do servidor:** Linux `x86_64` ou `aarch64` com glibc ≥ 2.28; fora disso → erro `unsupported` com mensagem em pt-BR.
- **Atualização do serviço:** só sem turnos ativos (`state.json.activeTurns === 0`); caso contrário fica adiada (`deferred`) e o serviço antigo continua.
- **Testes:** nunca abrem conexão SSH real; o teste contra o servidor real é a Task 10, executada pelo controlador.
- **Commits:** cada tarefa termina com commit no branch `fase1/conexao`.

## Review Focus

1. **Senha errada** → exatamente uma tentativa: nenhuma reconexão, nenhum novo `ssh.exe` até o usuário informar outra senha. Teste: Task 9, `stops after auth_failed and waits for a new password`.
2. **Pedido que não é de senha** (ex.: senha da chave, confirmação) → o auxiliar não entrega a senha. Teste: Task 2, `refuses prompts that are not password prompts`.
3. **Túnel que cai no meio de uma conversa** → reconecta e o cliente retoma com cursores, sem perder nem repetir eventos. Teste: Task 9, `resumes with cursors after the tunnel drops`.
4. **Serviço reiniciado no servidor (novo porto e token)** → a reconexão relê o status e usa os novos valores. Teste: Task 9, `rereads port and token when the service restarted`.
5. **Falha ao abrir o túnel** (porta não fica pronta) → o processo `ssh.exe` é encerrado. Teste: Task 7, `kills the tunnel process when the port never opens`.

## Estrutura de arquivos

```
packages/connection/
  src/sshConfig.ts        Task 1 — lista os Host do ~/.ssh/config
  src/askpass.ts          Task 2 — instala askpass.cmd + askpass.js
  src/sshExec.ts          Task 3 — executa ssh.exe, classifica erros
  src/passwordVault.ts    Task 4 — senhas em memória + lembradas cifradas
  src/remote/status.sh    Task 5 — status do servidor (JSON)
  src/remote/install.sh   Task 5 — runtime + serviço + início
  src/bundle.ts           Task 5 — empacota o dist do serviço (tar.gz)
  src/installer.ts        Task 6 — ensureService()
  src/tunnel.ts           Task 7 — túnel com prontidão e reconexão
  src/serviceClient.ts    Task 8 — cliente WebSocket do protocolo
  src/hostConnection.ts   Task 9 — máquina de estados por servidor
  src/cli.ts              Task 10 — ferramenta de linha de comando
```

---

### Task 1: Pacote e leitor do `~/.ssh/config`

**Files:**
- Create: `packages/connection/package.json` (`@escritorio-ia/connection`, `"type": "module"`, dependências `ws` `8.23.0`, `@escritorio-ia/protocol` `*`; dev `@types/ws` `8.18.2`), `packages/connection/tsconfig.json`
- Modify: `package.json` raiz (script `typecheck` acrescenta `tsc -p packages/connection`)
- Create: `packages/connection/src/sshConfig.ts`
- Test: `packages/connection/test/sshConfig.test.ts`

**Interfaces:**
- Produces:

```ts
export interface SshHostEntry { alias: string; hostName: string | null; user: string | null; port: number | null }
export function parseSshConfig(text: string): SshHostEntry[];
export function listSshHosts(configPath: string): SshHostEntry[]; // [] se o arquivo não existir
```

Regras:
- **Blocos:** cada linha `Host` abre um bloco.
- **Aliases:** um `Host` com vários nomes gera uma entrada por nome; nomes com `*`, `?` ou `!` são ignorados.
- **Campos:** `HostName`, `User` e `Port` não diferenciam maiúsculas e aceitam `Chave valor` ou `Chave=valor`.
- **O que se ignora:** comentários (`#`) e linhas vazias. `Match` e `Include` também, sem erro.
- **Ordem:** a do arquivo; um alias repetido mantém a primeira ocorrência.

- [ ] **Step 1: Testes**
  - `parses host blocks with HostName, User and Port`: usa o bloco do `vps-API` com o IP trocado por `10.0.0.1`;
  - `accepts key=value and mixed case`;
  - `skips wildcard and negated hosts`;
  - `splits multiple aliases on one Host line`;
  - `ignores comments, Match and Include`;
  - `listSshHosts returns an empty list for a missing file`.
- [ ] **Step 2: Rodar e ver falhar** — `npx vitest run packages/connection/test/sshConfig.test.ts` → FAIL.
- [ ] **Step 3: Implementar** (`git switch -c fase1/conexao` a partir do `main` atualizado; pacote, tsconfig e `sshConfig.ts`).
- [ ] **Step 4: Rodar e ver passar** — o mesmo comando → PASS; `npm run typecheck` sem erros.
- [ ] **Step 5: Commit** — `git commit -m "feat(connection): leitor do ssh config"`.

### Task 2: Auxiliar de senha

**Files:**
- Create: `packages/connection/src/askpass.ts`
- Test: `packages/connection/test/askpass.test.ts`

**Interfaces:**
- Produces:

```ts
export function defaultAskpassDir(localAppData: string): string; // <localAppData>\escritorio-ia\askpass
export function assertAsciiPath(dir: string): void;              // lança se houver espaço ou caractere fora de \x21-\x7e
export function installAskpass(opts: { dir: string; nodeExe: string; runAsNode: boolean }): string; // devolve o caminho do askpass.cmd
export const ASKPASS_SCRIPT: string;                             // conteúdo do askpass.js
```

Regras:
- `askpass.cmd`:
  ```
  @echo off
  set ELECTRON_RUN_AS_NODE=1        (só se runAsNode)
  "<nodeExe>" "%~dp0askpass.js" %*
  ```
  O `nodeExe` pode ter espaços: fica entre aspas dentro do `.cmd`. O caminho que precisa ser ASCII sem espaços é o do próprio `.cmd`.
- `askpass.js`, nesta ordem:
  1. junta `process.argv.slice(2)` como texto do pedido;
  2. se o texto não contiver `password` (sem diferenciar maiúsculas), sai com código 1;
  3. se `ESCRITORIO_SSH_PW` estiver vazia, sai com código 1;
  4. senão escreve exatamente `<senha>\n`.
- `installAskpass` chama `assertAsciiPath(dir)`, cria a pasta e regrava os dois arquivos.

- [ ] **Step 1: Testes** (rodam o `askpass.js` instalado com o `node` atual via `child_process.execFileSync(process.execPath, [script, prompt], { env })`):
  - `prints exactly the password and a newline for a password prompt` → `'segredo\n'`;
  - `refuses prompts that are not password prompts`: `Enter passphrase for key` → código 1, nenhuma saída (Review Focus 2);
  - `exits 1 without ESCRITORIO_SSH_PW`;
  - `assertAsciiPath rejects spaces and accents`;
  - `installAskpass writes a cmd that quotes nodeExe and sets ELECTRON_RUN_AS_NODE when asked`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar `askpass.ts`.**
- [ ] **Step 4: Rodar e ver passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(connection): auxiliar de senha restrito"`.

### Task 3: Executor do `ssh.exe`

**Files:**
- Create: `packages/connection/src/sshExec.ts`
- Test: `packages/connection/test/sshExec.test.ts`

**Interfaces:**
- Consumes: caminho do `askpass.cmd` (Task 2)
- Produces:

```ts
export type SshErrorKind = 'auth_failed' | 'host_key_changed' | 'unreachable' | 'timeout' | 'other';
export class SshError extends Error { constructor(public kind: SshErrorKind, message: string, public stderr: string) }
export type SpawnFn = typeof import('node:child_process').spawn;
export interface SshExecDeps { sshExe: string; knownHostsFile: string; askpassCmd: string; spawn?: SpawnFn }
export interface SshExec {
  baseArgs(): string[];
  run(host: string, command: string, opts: { password: string | null; stdin?: NodeJS.ReadableStream | Buffer | string; timeoutMs?: number }):
    Promise<{ code: number; stdout: string; stderr: string }>; // timeout → SshError('timeout'), mata o processo
  runChecked(...args: Parameters<SshExec['run']>): Promise<{ stdout: string; stderr: string }>; // código ≠ 0 → SshError(classifySshError(...))
  spawnTunnel(host: string, localPort: number, remotePort: number, opts: { password: string | null }): import('node:child_process').ChildProcess;
}
export function createSshExec(deps: SshExecDeps): SshExec;
export function classifySshError(stderr: string): SshErrorKind;
```

Regras:
- `baseArgs()` devolve as opções das Global Constraints, com `UserKnownHostsFile="<caminho com />"` entre aspas.
- `run` usa `[...baseArgs(), host, command]` e o ambiente das Global Constraints. O timeout padrão é 120 000 ms.
- `spawnTunnel` usa `[...baseArgs(), '-o', 'ExitOnForwardFailure=yes', '-N', '-L', '127.0.0.1:<local>:127.0.0.1:<remota>', host]`.
- `classifySshError`:

  | Trecho no stderr | Classe |
  |---|---|
  | `Permission denied` | `auth_failed` |
  | `REMOTE HOST IDENTIFICATION HAS CHANGED` ou `Host key verification failed` | `host_key_changed` |
  | `Could not resolve hostname`, `Connection refused`, `Connection timed out`, `No route to host`, `Network is unreachable` ou `Connection closed by` | `unreachable` |
  | qualquer outro | `other` |

- [ ] **Step 1: Testes** (com `spawn` falso que registra `args`/`env` e simula stdout/stderr/código):
  - `passes the hardened options and the host last`;
  - `sets askpass env and the password only when given`;
  - `pipes stdin to the process`;
  - `times out, kills the process and throws SshError timeout`;
  - `runChecked classifies auth, host key and unreachable failures`;
  - `spawnTunnel binds both ends to 127.0.0.1 with ExitOnForwardFailure`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar `sshExec.ts`.**
- [ ] **Step 4: Rodar e ver passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(connection): executor do ssh.exe com erros classificados"`.

### Task 4: Cofre de senhas

**Files:**
- Create: `packages/connection/src/passwordVault.ts`
- Test: `packages/connection/test/passwordVault.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Cipher { isAvailable(): boolean; encrypt(plain: string): Buffer; decrypt(data: Buffer): string }
export class PasswordVault {
  constructor(deps: { file: string; cipher: Cipher });  // <appData>/passwords.json
  get(host: string): string | null;                      // memória, senão lembrada (decifrada e posta na memória)
  set(host: string, password: string, opts: { remember: boolean }): void;
  isRemembered(host: string): boolean;
  invalidate(host: string): void;                        // apaga da memória e do arquivo
}
```

Regras:
- **Arquivo:** `{ "<host>": "<base64 do cifrado>" }`, gravado num arquivo temporário e depois renomeado.
- **Sem cifra disponível:** se `cipher.isAvailable()` for `false`, `remember` é ignorado e a senha fica só na memória.
- **`set` com `remember: false`:** apaga a senha lembrada, se houver.

- [ ] **Step 1: Testes** (cifra falsa reversível, pasta temporária):
  - `keeps passwords in memory by default and never writes them`;
  - `remembers through the cipher, never in plain text` (o arquivo não contém a senha);
  - `get decrypts a remembered password`;
  - `invalidate removes memory and file entries`;
  - `ignores remember when the cipher is unavailable`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(connection): cofre de senhas"`.

### Task 5: Scripts remotos e pacote do serviço

**Files:**
- Create: `packages/connection/src/remote/status.sh`, `packages/connection/src/remote/install.sh`
- Create: `packages/connection/src/bundle.ts`
- Test: `packages/connection/test/remoteScripts.test.ts`, `packages/connection/test/bundle.test.ts`

**Interfaces:**
- Produces:

```ts
// bundle.ts
export const NODE_VERSION = 'v24.22.3';
export interface ServiceBundle { tarGzPath: string; version: string }
export function buildServiceBundle(opts: { serviceDistDir: string; outDir: string; tarExe?: string }): ServiceBundle;
// lê a versão de <dist>/package.json; empacota service.mjs, package.json e package-lock.json com
// `tar.exe --format=ustar -czf`; o tarExe padrão é %SystemRoot%\System32\tar.exe
export function readRemoteScript(name: 'status.sh' | 'install.sh'): string;
export interface RemoteStatus {
  os: string; arch: string; glibc: string | null; runtimeVersion: string | null; installedVersion: string | null;
  running: boolean; server: { port: number; token: string; serviceVersion: string } | null; activeTurns: number | null;
}
export function parseStatusOutput(stdout: string): RemoteStatus; // linha `ESCRITORIO_STATUS <json>`
```

Regras dos scripts (bash, `set -euo pipefail`; só escrevem em `~/.escritorio-ia`):
- **`status.sh`** imprime uma linha `ESCRITORIO_STATUS {json}` com estes campos:
  - `os` (`uname -s`) e `arch` (`uname -m`);
  - `glibc` (primeira linha de `ldd --version`, só a versão, ou `null`);
  - `runtimeVersion` (`~/.escritorio-ia/runtime/node/bin/node -v`, ou `null`);
  - `installedVersion` (`version` de `~/.escritorio-ia/service/app/package.json`, ou `null`);
  - `running`: `server.json` existe, o `pid` responde a `kill -0`, `/proc/<pid>/cmdline` contém `service.mjs` e `/proc/<pid>/cwd` aponta para `$HOME/.escritorio-ia/service/app` — o número pode ter sido reaproveitado por outro processo da VPS compartilhada;
  - `server`: `port`, `token` e `serviceVersion` de `server.json`, se estiver rodando;
  - `activeTurns`: de `state.json`.

  Lê JSON com `sed`/`grep`; não depende de `jq`.
- **`install.sh`** recebe o tar.gz pelo stdin e a versão em `$1`. Passos:
  1. **Recusa** arquitetura fora de `x86_64`/`aarch64` ou glibc < 2.28, imprimindo `ESCRITORIO_ERROR unsupported <motivo>` e saindo com código 3.
  2. **Node:** se o runtime não for `v24.22.3`, baixa `node-v24.22.3-linux-<x64|arm64>.tar.xz` e o `SHASUMS256.txt` da mesma pasta, confere com `sha256sum -c` e troca a pasta.
  3. **Pacote novo:** extrai o stdin para `service/app.new` e roda ali `npm ci --omit=dev --ignore-scripts` com o `PATH` do runtime.
  4. **Para o serviço antigo** só se ele passar na mesma checagem de identidade do `status.sh`: `kill` no `pid` e espera até 10 s. Nunca mata outro processo. Se não conseguir ler o `pid` do `server.json`, não apaga o arquivo e sai com `ESCRITORIO_ERROR install_failed <motivo>`. Se o serviço antigo não terminar nos 10 s, **não troca as pastas**: sai com `ESCRITORIO_ERROR install_failed o serviço anterior não parou` (trocar a pasta com ele vivo faria duas instâncias dividirem os mesmos dados).
  5. **Troca as pastas:** `app` → `app.old` (apaga a `app.old` anterior) e `app.new` → `app`.
  6. **Inicia** com o comando das Global Constraints.
  7. **Espera** até 15 s por um `server.json` com `pid` vivo e imprime `ESCRITORIO_STATUS` (mesmo formato do `status.sh`).
- **Início sem atualizar:** o `install.sh` aceita `--start-only` (sem stdin), que só faz os passos 6 e 7.

- [ ] **Step 1: Testes**
  - `remoteScripts.test.ts`:
    - `both scripts pass bash -n` — `execFileSync('bash', ['-n', arquivo])`; o teste é pulado se `bash` não existir;
    - `install.sh pins node v24.22.3 and verifies SHASUMS256`;
    - `install.sh starts the service in a subshell with setsid nohup and stdin from /dev/null`;
    - `scripts only treat a pid as the service when cmdline has service.mjs and cwd is the app dir` (confere a checagem de `/proc/<pid>/cmdline` e `/proc/<pid>/cwd` nos dois scripts);
    - `scripts only write under ~/.escritorio-ia` — nenhum `>`, `rm`, `mv` ou `mkdir` fora de caminhos que começam com `$HOME/.escritorio-ia` ou `"$BASE`;
    - `parseStatusOutput reads the ESCRITORIO_STATUS line and ignores other output`.
  - `bundle.test.ts`:
    - `packs service.mjs, package.json and package-lock.json and reports the version` — dist falso numa pasta temporária; confere a lista com `tar.exe -tzf`; pulado fora do Windows.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(connection): scripts remotos e pacote do serviço"`.

### Task 6: Instalador (`ensureService`)

**Files:**
- Create: `packages/connection/src/installer.ts`
- Test: `packages/connection/test/installer.test.ts`

**Interfaces:**
- Consumes: `SshExec`, `SshError` (Task 3); `readRemoteScript`, `parseStatusOutput`, `ServiceBundle` (Task 5)
- Produces:

```ts
export type InstallStep = 'checking' | 'uploading' | 'installing' | 'starting';
export interface EnsureResult { port: number; token: string; serviceVersion: string; deferredUpdate: boolean }
export class InstallError extends Error { constructor(public kind: 'unsupported' | 'install_failed' | 'start_failed', message: string, public logTail: string) }
export function ensureService(opts: { exec: SshExec; host: string; password: string | null; bundle: ServiceBundle;
  onStep?: (step: InstallStep) => void }): Promise<EnsureResult>;
```

Regras:
1. Roda `bash -s` com o `status.sh` pelo stdin e lê o resultado.
2. Decide:
   - **Rodando e versão igual:** devolve o `server` (`deferredUpdate: false`).
   - **Rodando, versão diferente e `activeTurns > 0`:** devolve o `server` atual com `deferredUpdate: true`.
   - **Senão:** envia o tar.gz pelo stdin para o `install.sh` (`bash -c '<script>' install <versão>`, com o script como argumento base64 decodificado no servidor, porque o stdin leva o tar) e lê o `ESCRITORIO_STATUS` final.
   - **Instalado, mas parado e na mesma versão:** usa `--start-only`.
3. Trata as falhas:
   - `ESCRITORIO_ERROR unsupported` → `InstallError('unsupported', 'Este servidor não é compatível: <motivo>')`;
   - outra falha do script → `install_failed`, com as últimas 40 linhas do stderr;
   - sem `server` no fim → `start_failed`;
   - `SshError` sobe sem embrulho.

- [ ] **Step 1: Testes** (`SshExec` falso que responde por roteiro):
  - `returns the running server without installing when versions match`;
  - `defers the update while turns are active`;
  - `uploads and installs when the service is missing`;
  - `uses --start-only when installed but stopped`;
  - `maps unsupported and failed installs to InstallError`;
  - `propagates auth_failed from ssh untouched`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(connection): instalação e atualização do serviço"`.

### Task 7: Túnel

**Files:**
- Create: `packages/connection/src/tunnel.ts`
- Test: `packages/connection/test/tunnel.test.ts`

**Interfaces:**
- Consumes: `SshExec.spawnTunnel` (Task 3)
- Produces:

```ts
export function findFreePort(): Promise<number>;
export function waitForPort(port: number, timeoutMs: number): Promise<void>;
export interface Tunnel { localPort: number; process: import('node:child_process').ChildProcess; close(): void; exited: Promise<{ code: number | null; stderr: string }> }
export function openTunnel(opts: { exec: SshExec; host: string; remotePort: number; password: string | null; readyTimeoutMs?: number }): Promise<Tunnel>;
```

Regras:
- `openTunnel` escolhe a porta local com `findFreePort`, chama `spawnTunnel` e espera a porta com `waitForPort` (padrão 10 000 ms).
- Se o processo sair antes ou a porta não abrir, mata o processo e lança `SshError` com a classe tirada do stderr (`classifySshError`) ou `timeout`.
- `close()` mata o processo; `exited` resolve uma vez só.

- [ ] **Step 1: Testes** (`SshExec` falso cujo processo de túnel abre um servidor TCP local na porta pedida):
  - `resolves when the forwarded port accepts connections`;
  - `kills the tunnel process when the port never opens` (Review Focus 5);
  - `rejects with auth_failed when ssh exits with Permission denied`;
  - `close kills the process`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(connection): túnel com prontidão e limpeza"`.

### Task 8: Cliente do protocolo

**Files:**
- Create: `packages/connection/src/serviceClient.ts`
- Test: `packages/connection/test/serviceClient.test.ts`

**Interfaces:**
- Consumes: tipos e `PROTOCOL_VERSION` de `@escritorio-ia/protocol`
- Produces:

```ts
export interface ServiceClientEvents {
  event(envelope: EventEnvelope): void; agent(summary: AgentSummary): void; welcome(agents: AgentSummary[]): void; closed(reason: string): void;
  resync(agentId: string): void;              // o log do serviço ficou atrás do cursor (queda forte): recarregar o histórico
}
export class ServiceClient {
  constructor(opts: { url: string; token: string; cursors: Map<string, number>; requestTimeoutMs?: number; WebSocketImpl?: typeof WebSocket });
  connect(): Promise<AgentSummary[]>;          // hello → welcome; falha com 'unauthorized'/'protocol_mismatch'
  request<T = unknown>(request: ClientRequest): Promise<T>; // id incremental; ok:false → ServiceRequestError(code, message)
  on<K extends keyof ServiceClientEvents>(name: K, fn: ServiceClientEvents[K]): () => void;
  readonly cursors: Map<string, number>;       // atualizado a cada envelope (maior seq por agente)
  close(): void;
}
export class ServiceRequestError extends Error { constructor(public code: string, message: string) }
```

Regras:
- **`hello`:** envia os `cursors` atuais.
- **Cursor à frente do serviço:** se o `welcome` trouxer um agente com `lastSeq` menor que o cursor guardado (log perdido numa queda forte), o cliente zera o cursor desse agente e emite `resync(agentId)`.
- **Envelopes:** um envelope com `seq` menor ou igual ao cursor do agente é ignorado (proteção contra repetição); os demais atualizam o cursor e são emitidos.
- **Requests:** expiram em `requestTimeoutMs` (padrão 30 000) com `ServiceRequestError('timeout')`.
- **Fechamento:** pendências são rejeitadas com `ServiceRequestError('disconnected')`, e o evento `closed` é emitido.

- [ ] **Step 1: Testes** — de integração, com o serviço real do Plano 1 (`runService` com `FakeSdk` num `home` temporário, importados de `@escritorio-ia/service` via caminho de workspace):
  - `connects, lists agents and creates one`;
  - `receives the event stream of a scripted turn`;
  - `drops envelopes at or below the cursor`;
  - `rejects requests after the socket closes`;
  - `fails fast with a wrong token`;
  - `resets a cursor ahead of the service and emits resync`;
  - `request times out`.
- [ ] **Step 2–4: falhar, implementar, passar.**
- [ ] **Step 5: Commit** — `git commit -m "feat(connection): cliente do protocolo com cursores"`.

### Task 9: `HostConnection` (máquina de estados por servidor)

**Files:**
- Create: `packages/connection/src/hostConnection.ts`, `packages/connection/src/index.ts`
- Test: `packages/connection/test/hostConnection.test.ts`

**Interfaces:**
- Consumes: Tasks 3–8
- Produces:

```ts
export type HostState = 'idle' | 'needs_password' | 'connecting' | 'installing' | 'tunneling' | 'connected'
  | 'reconnecting' | 'auth_required' | 'host_key_changed' | 'unsupported' | 'error';
export interface HostStatus { state: HostState; message: string | null; deferredUpdate: boolean; serviceVersion: string | null }
export class HostConnection {
  constructor(deps: { host: string; exec: SshExec; vault: PasswordVault; bundle: ServiceBundle;
    backoffMs?: number[]; ensure?: typeof ensureService; open?: typeof openTunnel; createClient?: (url: string, token: string, cursors: Map<string, number>) => ServiceClient });
  readonly status: HostStatus;
  readonly client: ServiceClient | null;       // o cliente conectado do momento
  onStatus(fn: (s: HostStatus) => void): () => void;
  onClient(fn: (c: ServiceClient) => void): () => void; // a cada (re)conexão
  connect(password?: { value: string; remember: boolean }): Promise<void>;
  disconnect(): Promise<void>;
}
```

Regras:
- **Sem senha** (nem informada, nem no cofre) e o servidor não aceita chave → estado `needs_password`. Na prática: tenta sem senha e, se vier `auth_failed` sem ter usado senha, vai para `needs_password` sem contar como falha.
- **Conexão:** `connecting` → `ensureService` (`installing` enquanto o `onStep` relatar instalação) → `tunneling` (`openTunnel`) → `ServiceClient.connect()` → `connected`.
- **Cursores:** mantidos entre reconexões, num `Map` por servidor.
- **Senha errada:** `SshError('auth_failed')` com senha → `vault.invalidate(host)`, estado `auth_required` com a mensagem `Senha recusada pelo servidor. Digite a senha novamente.` Para tudo, sem reconectar (Review Focus 1).
- **Outros erros terminais:**
  - `host_key_changed` → estado `host_key_changed`, mensagem `A identidade do servidor mudou. Confirme antes de continuar.`;
  - `InstallError('unsupported')` → estado `unsupported`.
- **Túnel ou socket caindo depois de conectado:** `reconnecting`, com espera crescente (`backoffMs`). Cada tentativa refaz o `ensureService`, que relê porta e token (Review Focus 4), e o túnel, e conecta o cliente com os cursores.
- **`disconnect()`:** fecha cliente e túnel e cancela reconexões; o estado vai para `idle`.

- [ ] **Step 1: Testes** (dependências falsas injetadas; o cliente falso registra os cursores que recebe):
  - `goes idle → connecting → tunneling → connected`;
  - `asks for a password when none is known and ssh refuses`;
  - `stops after auth_failed and waits for a new password` — nenhuma nova chamada a `ensure`/`open` até um novo `connect`;
  - `resumes with cursors after the tunnel drops` — o cliente novo recebe o `Map` com os `seq` anteriores (Review Focus 3);
  - `rereads port and token when the service restarted` — o segundo `ensure` devolve outra porta e outro token, usados no túnel e no cliente;
  - `reports host_key_changed and unsupported without retrying`;
  - `disconnect cancels pending reconnects`.
- [ ] **Step 2–4: falhar, implementar, passar.** `index.ts` reexporta a API pública.
- [ ] **Step 5: Commit** — `git commit -m "feat(connection): conexão por servidor com reconexão"`.

### Task 10: Ferramenta de linha de comando e teste no servidor real (executada pelo controlador)

**Files:**
- Create: `packages/connection/src/cli.ts`, `tools/connect.mjs` (roda o `cli.ts` com `node --experimental-strip-types` ou via esbuild)
- Modify: `docs/superpowers/spikes/2026-11-22-fase0-resultados.md` (seção "Fase 1 · Plano 2 — conexão no servidor real")

**Interfaces:**
- Consumes: tudo das Tasks 1–9; `ESCRITORIO_SSH_PW` só no ambiente do controlador (a CLI usa essa variável como senha, sem lembrar)
- Produces: `node tools/connect.mjs <host> <comando>`, com os comandos:
  - `status` — instala/atualiza se preciso e mostra `HostStatus` + `host.info`;
  - `smoke <cwd>` — cria um agente Haiku em `<cwd>`, manda `Diga apenas: ok`, espera o `turn_end` e fecha o agente;
  - `drop-test <cwd>` — manda `Conte de 1 a 400, um número por linha.`, mata o processo do túnel no meio e confere que a reconexão entrega o resto sem buracos;
  - `stop-service` — encerra o serviço remoto pelo `pid`.

- [ ] **Step 1: Build do serviço** — `node packages/service/scripts/build.mjs`.
- [ ] **Step 2: Instalação real** — `node tools/connect.mjs vps-API status`.
  Expected: estados `connecting` → `installing` (ou nada a instalar, se a versão já estiver lá) → `connected`; `host.info` com `isRoot: true`; o comando volta em segundos (sem travar a sessão).
- [ ] **Step 3: Conversa** — `node tools/connect.mjs vps-API smoke /root/escritorio-ia-teste`.
  Expected: `turn_end` com `success` e texto `ok`.
- [ ] **Step 4: Queda do túnel** — `node tools/connect.mjs vps-API drop-test /root/escritorio-ia-teste`.
  Expected: `reconnecting` → `connected`, eventos contíguos até o `turn_end` (`GAPS 0`).
- [ ] **Step 5: Encerrar e registrar** — `node tools/connect.mjs vps-API stop-service`; conferir com `pgrep -fc '[s]ervice.mjs'` → `0`; anotar os resultados no relatório e commitar com `git commit -m "docs: conexão testada no servidor real"`.
