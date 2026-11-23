# Escritório Virtual de Agentes — Documento de design (v1)

Data: 2026-11-22 · Status: **aprovado pelo usuário em 2026-11-22**, com ajuste posterior de autenticação por senha (§3, §5.2) decorrente da decisão de não alterar o acesso à VPS
Nome de trabalho do app: **Escritório de IAs** (id técnico `escritorio-ia`) — *proposta, pode mudar.*

Legenda: **[Usuário]** = decidido pelo usuário · **[Proposta]** = escolha minha, ajustável · **[Builder]** = fica a critério de quem implementar.

---

## 1. Intenção e porquê

Hoje o usuário trabalha com 3 janelas do VS Code conectadas por Remote-SSH a servidores Linux diferentes, cada uma com ~3 chats da extensão do Claude Code rodando em paralelo (~9 conversas). Isso exige manter as janelas abertas, alternar entre elas para ver quem terminou e reabrir tudo quando algo cai.

O app substitui essas janelas por **um único app desktop no Windows**, no formato de um **escritório virtual em pixel art** (estilo Gather):

- cada **sala** é um **servidor + pasta**;
- cada **bonequinho** é uma **conversa do Claude Code** naquela pasta;
- clicar no bonequinho abre um **chat visual igual ao do VS Code**;
- o usuário vê **na hora** quem está trabalhando, quem terminou e quem precisa dele.

Sucesso = o usuário consegue fazer o dia de trabalho inteiro pelo app, sem abrir o VS Code para conversar com o Claude, mandando tarefas para vários agentes e sendo avisado quando cada um termina ou precisa de uma decisão.

## 2. Objetivos, não-objetivos e anti-objetivos

### Objetivos
1. **[Usuário]** App desktop para Windows 11, feito a partir do **Pixel Agents** (MIT, pixel-agents-hq/pixel-agents, v1.6.0).
2. **[Usuário]** Salas ilimitadas, criadas pelo usuário. Sala = servidor SSH + pasta. Várias salas podem usar o **mesmo servidor com pastas diferentes**.
3. **[Usuário]** Agentes (conversas) ilimitados por sala; cada um mantém o **próprio contexto** (conversa contínua, com mensagens de acompanhamento) e o **próprio modelo**, escolhido por conversa.
4. **[Usuário]** **Chat visual igual ao do VS Code**, com as funções dele (por etapas — ver §9).
5. **[Usuário]** **Importar conversas antigas** (as criadas pela extensão do VS Code ou pela CLI) de uma pasta do servidor e continuá-las no app.
6. **[Usuário]** Experiência de conexão **o mais próxima possível do VS Code Remote-SSH** (abordagem A, ver §4).
7. **[Proposta]** Os agentes **continuam trabalhando com o app fechado**, o PC desligado ou a internet caída; ao reabrir, o app mostra tudo o que aconteceu.
8. **[Proposta]** Avisos do Windows (toasts) quando um agente termina, pede permissão, faz uma pergunta ou dá erro.

### Não-objetivos (por enquanto)
- **[Usuário]** Uso por outras pessoas (equipe, clientes), distribuição, multiusuário, login por chave de API.
- **[Proposta]** Editor de código / IDE dentro do app (o app não substitui o VS Code para editar arquivos; só substitui o chat).
- **[Proposta]** Servidores Windows ou macOS (só Linux x64/arm64 no protótipo).
- **[Proposta]** Agentes rodando na própria máquina Windows (sala "local").
- **[Proposta]** Outras CLIs de IA (Codex, Gemini etc.), app no celular, integração com Remote Control da Anthropic.
- **[Proposta]** Fazer o VS Code enxergar as conversas criadas no app (elas ficam no mesmo histórico do servidor e podem ser retomadas com `claude --resume`, mas isso não é requisito).

### Anti-objetivos (falha mesmo que "funcione")
- **Perder mensagens ou respostas** (do usuário ou do Claude), inclusive em queda de conexão. Ser menos confiável que o VS Code no ciclo principal é falha.
- **Expor qualquer porta na rede.** Tudo passa por túnel SSH, como no VS Code.
- **Ler, copiar ou repassar credenciais do Claude.** O app nunca toca no login; o Claude Code de cada servidor usa o próprio login.
- **Exigir root** nos servidores.
- **Atrapalhar o uso do VS Code nos mesmos servidores**: não instalar hooks nem alterar `~/.claude/settings.json` do usuário; não escrever na mesma conversa ao mesmo tempo que o VS Code.
- Usar "Claude" no nome do app ou copiar a arte do Gather.

## 3. Restrições

- **Cliente:** Windows 11 (usuário tem Node 24, Git e OpenSSH 10 instalados).
- **Servidores:** Linux x64 ou arm64 com glibc ≥ 2.28 e kernel ≥ 4.18 (mesmos requisitos do VS Code Server), acesso HTTPS de saída (já necessário para o Claude Code falar com a Anthropic), Claude Code **já logado** (o login feito pela extensão do VS Code fica em `~/.claude/` no servidor e é o mesmo usado pela CLI).
- **SSH:** o mesmo acesso que o VS Code Remote-SSH já usa hoje (hosts do `~/.ssh/config`, autenticação por chave). O servidor precisa permitir encaminhamento de porta (`AllowTcpForwarding`), o que o Remote-SSH também exige — se o VS Code conecta, o app conecta.
- **Plano Claude:** assinatura do usuário (Pro/Max/Ultra). Uso pessoal com o próprio login no binário oficial é o uso previsto pela Anthropic; o app nunca manipula tokens. As 9+ conversas dividem os limites de uso do plano.
- **Mudança rápida do Claude Code:** a CLI teve 572 versões desde fev/2025; o Agent SDK acompanha a versão da CLI. A versão do SDK deve ser **fixada** no serviço e atualizada de propósito.
- **Licenças:** Pixel Agents é MIT (manter LICENSE e créditos); personagens baseados no pack CC0 "Metro City" (JIK-A-4). Como o uso é pessoal, não há restrição de redistribuição a tratar agora.
- **Autenticação SSH [Usuário]:** o servidor é acessado como `root` com senha (o host `vps-API` no `~/.ssh/config` tem `PubkeyAuthentication no`, `StrictHostKeyChecking no` e `UserKnownHostsFile=/dev/null`). **Nada no acesso à VPS pode ser alterado** — nem no servidor (sshd, `authorized_keys`, usuários, senhas) nem no `~/.ssh/config` do usuário —, porque outras pessoas usam a mesma VPS. Consequência: **login por senha é requisito da Fase 1** (ver §5.2).
- **Ambiente verificado em 2026-11-22 (servidor `vps-API`, conexão de teste feita deste PC):** Ubuntu 24.04.4 LTS, x86_64, kernel 6.8, glibc 2.39, 24 CPUs, 128 GB de RAM, 1,3 TB livres. Node do sistema é v18.19.1 (antigo — confirma a decisão de o serviço trazer Node próprio). `claude` não está no PATH; existe só o binário da extensão do VS Code (2.1.329) — o serviço usa o binário que vem com o SDK. Login do Claude presente em `~/.claude/`. 23 conversas antigas em `/root/orbit-gabriel`. sshd permite encaminhamento TCP e de socket. `KillUserProcesses` no padrão do Ubuntu (não mata processos no logout). Acesso HTTPS a `registry.npmjs.org`, `nodejs.org` e `api.anthropic.com` OK.
- **Usuário `root`:** os agentes rodam como `root`, igual ao VS Code hoje. O Claude Code costuma recusar o modo "pular permissões" quando roda como root — **verificar no spike**; se confirmado, esse modo não aparece no seletor.

## 4. Abordagens consideradas

**A — Serviço fixo em cada servidor (ESCOLHIDA [Usuário]).** Na primeira conexão o app instala, via SSH, um pequeno serviço no servidor (um por servidor, atendendo todas as salas daquele servidor). O serviço roda as conversas pelo **Agent SDK** (a biblioteca oficial que encapsula o Claude Code). O app no Windows é a "janela": conecta por túnel SSH e desenha escritório e chats. É a mesma arquitetura do VS Code Remote-SSH (VS Code Server instalado sozinho + interface local por túnel), com uma diferença proposital: fechar o app **não** mata os agentes.

**B — Tudo pelo app (descartada).** O app abriria o `claude` direto no servidor pela conexão SSH, sem instalar nada. Mais simples, mas a tarefa morre se o app fechar, o PC dormir ou a conexão cair — falha no caso "mando a tarefa e vou fazer outra coisa", e é a opção menos parecida com o VS Code.

**C — Sessões em segundo plano oficiais (`claude --bg` + `claude agents --json`) como motor (descartada).** Não há forma oficial de mandar mensagens e aprovar permissões a partir de um chat visual — só pelo terminal. Não atende o chat igual ao do VS Code.

Evidência de que A replica o chat do VS Code: a extensão do Claude Code (v2.1.330, inspecionada na máquina do usuário) roda no servidor e conversa com o binário `claude` via `--input-format stream-json --output-format stream-json`, usando as mesmas funções do Agent SDK (`canUseTool`, `setModel`, `setPermissionMode`, `includePartialMessages`). O app usará o mesmo caminho.

## 5. Arquitetura

```
 WINDOWS 11                                         SERVIDOR LINUX (1 por host)
+--------------------------------------------+     +------------------------------------------+
| App Electron                               |     | Serviço "escritorio-ia" (Node próprio)   |
|                                            |     |  ~/.escritorio-ia/                        |
|  Processo principal (Node)                 | SSH |  - escuta só em 127.0.0.1:<porta> + token|
|   - Gerenciador de hosts/salas             |túnel|  - registro de agentes e salas (pastas)  |
|   - ssh.exe (OpenSSH do Windows):          |<===>|  - 1 query do Agent SDK por agente ativo |
|       bootstrap/instalação + túnel -L      |     |      -> processo `claude` (binário do SDK)|
|   - Cliente do protocolo (WebSocket)       |     |  - log de eventos por agente (replay)    |
|   - Runtime do escritório (Pixel Agents)   |     |  - lista/importa conversas antigas       |
|   - Notificações do Windows                |     |                                          |
|                                            |     | ~/.claude/ (do usuário, intocado):       |
|  Renderer (React)                          |     |  login, settings, CLAUDE.md, MCP, hooks, |
|   - Escritório (UI do Pixel Agents)        |     |  histórico das conversas (.jsonl)        |
|   - Painel de chat (novo, estilo VS Code)  |     +------------------------------------------+
+--------------------------------------------+
```

### 5.1 Serviço no servidor ("agent host")
- **[Proposta]** Node.js 24 LTS próprio (baixado do site oficial e verificado por SHA-256), instalado em `~/.escritorio-ia/runtime/` — não depende de Node no servidor, como o VS Code Server. Dependências instaladas com `npm ci` no próprio servidor a partir de um lockfile enviado pelo app (o SDK traz o binário nativo do Claude Code como dependência opcional da plataforma).
- **[Proposta]** Iniciado desacoplado da sessão SSH (`setsid`/`nohup`), com `server.json` (pid, porta, token aleatório de 256 bits, versão) com permissão 0600. Sobrevive ao logout do SSH. Se o servidor matar processos do usuário no logout (`KillUserProcesses=yes`), o app detecta e avisa (serviço systemd de usuário fica para a Fase 2).
- **Um serviço por servidor** atende todas as salas (pastas) daquele servidor.
- **Cada agente** = uma `query()` do Agent SDK em modo de entrada contínua (streaming input), com:
  - `cwd` = pasta da sala; `model` e `permissionMode` escolhidos pelo usuário;
  - `canUseTool` → envia o pedido de permissão/pergunta ao app e **espera indefinidamente** a resposta;
  - `includePartialMessages` → texto da resposta aparece em tempo real;
  - `setModel()` / `setPermissionMode()` para trocar modelo e modo no meio da conversa; `interrupt()` para Parar;
  - `resume` / `forkSession` para continuar conversas antigas;
  - **o agente precisa se comportar como no VS Code**: mesmo system prompt do Claude Code e carregando CLAUDE.md, settings, hooks, MCP, skills e plugins do servidor (no SDK: preset de system prompt `claude_code` e `settingSources` de usuário/projeto/local — **confirmar os padrões da versão fixada do SDK no spike**).
- **[Proposta] Economia de memória:** agente sem atividade e sem nada pendente por 30 min tem o processo `claude` encerrado ("dormindo"); a próxima mensagem retoma a mesma sessão de forma transparente. Ao retomar, o serviço **reaplica** o modo de permissão do agente (a retomada não restaura o modo sozinha).
- **Log de eventos por agente**, numerado (`seq`), gravado em disco (`~/.escritorio-ia/agents/<id>/events.jsonl`): é o que permite ao app, ao reconectar, pedir "tudo depois do seq N" e não perder nada.
- **Conversas antigas:** usa `listSessions()` / `getSessionMessages()` do SDK sobre o histórico do Claude Code (`~/.claude/projects/...`), que é compartilhado com a extensão do VS Code. A lista da sala usa `includeWorktrees: false` (senão entram conversas de outras worktrees do mesmo repositório, de outras pessoas), pagina (pastas com dezenas de conversas) e carrega históricos grandes (até centenas de MB) por partes (`limit`/`offset`).

### 5.2 Conexão SSH e instalação (no molde do VS Code)
- **[Proposta]** Usa o **`ssh.exe` do Windows** (OpenSSH), não uma biblioteca SSH em JavaScript — assim valem o mesmo `~/.ssh/config`, chaves, agente SSH, `ProxyJump` e `known_hosts` que o VS Code usa.
- Lista de servidores vem dos `Host` do `~/.ssh/config` (como o Remote-SSH), com opção de digitar `usuario@host`.
- **Bootstrap** (uma conexão curta): detecta SO/arquitetura/glibc, verifica se o serviço existe e qual versão; se faltar ou estiver desatualizado, envia o pacote do serviço pela própria conexão SSH (sem depender de scp/sftp), instala o runtime e as dependências, inicia o serviço e devolve porta + token. O app mostra uma barra de progresso, como o VS Code na primeira conexão.
- **Túnel** (conexão longa): `ssh -N -L 127.0.0.1:<porta local livre>:127.0.0.1:<porta remota>` com keepalive; reconexão automática com espera crescente.
- **Atualização do serviço:** o app carrega a versão do serviço; se a do servidor for diferente, atualiza quando nenhum agente estiver no meio de uma tarefa (senão adia e avisa).
- O Windows OpenSSH não multiplexa conexões; bootstrap e túnel usam conexões separadas (aceitável).
- **Senha (requisito [Usuário]; detalhes [Proposta]):**
  - O app atende o pedido de senha do `ssh.exe` com um auxiliar próprio (`SSH_ASKPASS` + `SSH_ASKPASS_REQUIRE=force`), como o VS Code faz: na primeira conexão a um servidor, abre uma janela pedindo a senha.
  - **Padrão:** a senha fica **só na memória** enquanto o app está aberto. As duas conexões por servidor (instalação e túnel) e as reconexões (queda de rede, PC suspenso) usam a senha da memória, sem perguntar de novo. Ao reabrir o app, ele pede uma vez por servidor.
  - **Opcional:** caixa "lembrar a senha neste PC", guardada criptografada pelo Windows (DPAPI, via `safeStorage` do Electron). Desligada por padrão.
  - **Nunca insistir com senha errada:** `NumberOfPasswordPrompts=1`; uma falha de autenticação interrompe as tentativas automáticas e volta a pedir a senha ao usuário. Assim o app não dispara bloqueios por tentativas erradas (ex.: fail2ban) que afetariam o IP do usuário.
  - **Identidade do servidor:** sem mexer no `~/.ssh/config`, o app passa às próprias conexões um `known_hosts` dele (`%APPDATA%\escritorio-ia\known_hosts`, `StrictHostKeyChecking=accept-new`, via `-o`, que tem precedência sobre o config). Ele registra a identidade do servidor na primeira conexão e recusa se ela mudar (com opção de aceitar a nova), para não enviar a senha de root a um impostor.
- **[Proposta]** O protótipo assume que o servidor acessa `nodejs.org` e `registry.npmjs.org` por HTTPS durante a instalação. Instalação sem internet no servidor (pacote montado no Windows para Linux e enviado pronto) só entra se algum servidor precisar.

### 5.3 Protocolo app ↔ serviço
- **[Proposta]** WebSocket com mensagens JSON versionadas, sobre o túnel. Primeiro passo: `hello` com token e versão do protocolo; versões incompatíveis disparam a atualização do serviço.
- **Comandos (app → serviço), mínimo:** `host.info` (versão do Claude Code, se está logado, modelos disponíveis), `fs.listDirs` (para escolher a pasta da sala), `sessions.list` (conversas antigas da pasta), `agent.create` (sala, nome, modelo, modo, opcional: retomar/copiar conversa), `agent.send` (texto), `agent.interrupt`, `agent.setModel`, `agent.setMode`, `agent.permission.respond` (permitir / permitir sempre / negar com motivo), `agent.question.respond`, `agent.close`, `agent.subscribe` (a partir do `seq`).
- **Eventos (serviço → app), mínimo:** mudança de estado; mensagem do usuário; texto do assistente (parcial e final); raciocínio resumido (quando houver); início/fim de ferramenta com entrada e resultado; pedido/resolução de permissão; pergunta/resposta; aprovação de plano; fim de turno (duração, tokens); uso de contexto; troca de modelo/modo; erro.
- **[Proposta]** O serviço aceita mais de uma conexão ao mesmo tempo e repassa os eventos a todas (ex.: o app reaberto antes de a conexão antiga cair). Não há controle de concorrência além disso: o uso esperado é um único PC.
- Esquemas exatos: **[Builder]**.

### 5.4 App desktop (Electron)
- **[Proposta]** Electron + TypeScript; renderer em React 19 + Vite + Tailwind (o que o Pixel Agents já usa); testes com Vitest e Playwright (também já usados no Pixel Agents).
- **Reuso do Pixel Agents:**
  - **Mantém:** a UI do escritório (motor de desenho, mapa, personagens e guarda-roupa, animações, balões, barra de cartões, barra de contexto, editor de layout, sons/música) e as partes do runtime que cuidam de layout, assets, personagens, assentos, ordem dos cartões, configurações, "Directories" e mapeamento para "Areas".
  - **Troca:** o transporte (WebSocket/postMessage) por IPC do Electron; a origem dos agentes (hooks + transcrições + terminais) por uma **ponte de agentes remotos** que converte os eventos do serviço nos eventos de agente que o escritório já entende (`toolStart`, `toolEnd`, `turnEnd`, `permissionRequest`, `sessionStart`…).
  - **Remove:** adaptador do VS Code, instalação de hooks e o passo de consentimento de hooks da introdução, terminais PTY (guardados para o "modo terminal" da Fase 2), barra de uso via statusLine (volta na Fase 2 por outro caminho).
  - A fronteira exata do reuso é **[Builder]**; a regra é mexer o mínimo possível no código do escritório.
- **Salas no escritório:** a sala reaproveita o conceito de "Directory" do Pixel Agents, agora com servidor (`hostId` + caminho). **[Proposta]** O escritório padrão vem com várias salas desenhadas (áreas com nome visível); cada sala nova ocupa a próxima área livre e o usuário pode reorganizar no editor. Expansão automática do prédio fica para a Fase 2.
- **Todos os agentes são "headless"** no vocabulário do Pixel Agents (sem terminal); clicar no personagem ou no cartão **abre o chat** em vez de focar um terminal.
- **Notificações:** toast do Windows quando um agente pede permissão, faz pergunta, termina (se o chat dele não estiver em foco) ou dá erro; clicar no toast abre o chat do agente. Sons do Pixel Agents opcionais. Ao reabrir o app, um resumo do que aconteceu fora ("3 agentes terminaram, 1 pede permissão").
- **[Proposta] Configuração "parar os agentes quando eu fechar o app":** existe, mas vem **desligada**.

### 5.5 Onde cada dado fica
- **No Windows** (`%APPDATA%\escritorio-ia\`): servidores e salas, layout do escritório, personagens, assentos, ordem dos cartões, configurações, último `seq` visto por agente.
- **No servidor** (`~/.escritorio-ia/`): runtime, serviço, `server.json`, registro de agentes (id, sala, sessão do Claude, nome, modelo, modo, estado), log de eventos, logs do serviço.
- **No servidor, do próprio Claude Code** (`~/.claude/`, intocado): login, configurações, histórico das conversas.
- **[Proposta]** O serviço é a fonte da verdade dos agentes; as salas são do app. Ao conectar, o app reconcilia: um agente cuja pasta não tenha sala no app ganha uma sala criada automaticamente (ex.: depois de reinstalar o app).

## 6. Telas e fluxos

```
+---------------------------------------------+------------------------------------+
| [srv-a: conectado] [srv-b: conectando...]   |  CHAT - Ana  (srv-a  /home/app-x)  |
+---------------------------------------------+  Modelo [Opus 5.5 v] Modo [Manual v]|
|  ESCRITORIO                                 |  Contexto [=====-----] 48%  [Parar]|
|  +-- srv-a /app-x --+  +-- srv-a /app-y --+ |------------------------------------|
|  |  Ana (v) Beto(...)|  | Caio (digitando)| |  Voce: corrige o bug do login      |
|  +------------------+  +------------------+ |  Claude: vou olhar o auth.ts...    |
|  +-- srv-b /api ----+  +-- (sala livre) --+ |   > Leu auth.ts                    |
|  |  Duda (?)        |  |                  | |   > Editar auth.ts  (+3 -1) [diff] |
|  +------------------+  +------------------+ |   ! Permitir editar auth.ts?       |
|                                             |     [Permitir] [Sempre] [Negar]    |
|---------------------------------------------|------------------------------------|
| [Ana v][Beto ...][Caio *][Duda ?] [+ Agente]|  [ Escreva a mensagem...     ] [>] |
+---------------------------------------------+------------------------------------+
  (v) terminou   (...) pedindo permissao   (?) pergunta   (*) trabalhando
```

**Fluxos principais**
1. **Adicionar servidor:** escolher um `Host` do `~/.ssh/config` → app conecta, instala/atualiza o serviço com progresso → servidor aparece como conectado. Se o Claude Code não estiver logado no servidor, o app explica como logar (rodar `claude` e `/login` no servidor).
2. **Criar sala:** escolher servidor → navegar/digitar a pasta (com sugestões das pastas que já têm conversas do Claude) → nome → sala aparece numa área do escritório.
3. **Criar agente:** na sala, "+ Agente" → personagem, nome, modelo, modo (padrões da sala ou globais) → personagem surge e senta; opcionalmente já com a primeira mensagem.
4. **Conversar:** mensagem → resposta em tempo real no chat; personagem anima (digitando/lendo); ao fim, balão ✓ e toast se o usuário estiver olhando outra coisa. Enviar mensagem com o agente trabalhando: entra na fila, como no VS Code **[Proposta]**.
5. **Permissão / pergunta / plano:** cartão no chat (com diff quando for edição de arquivo) + balão no personagem + toast; resposta pelos botões.
6. **Trocar modelo/modo, Parar:** pelos controles do topo do chat, a qualquer momento.
7. **Fechar e reabrir o app:** agentes seguem no servidor; ao reabrir, reconecta, recebe os eventos perdidos e mostra o resumo.
8. **Importar conversa antiga:** na sala, "Conversas" lista as conversas daquela pasta no servidor (inclusive as do VS Code), com título, data e tamanho → clicar cria um agente com o histórico. **[Proposta]** Se a conversa teve atividade nos últimos 10 min (pode estar aberta no VS Code), o padrão é **abrir uma cópia** (`forkSession`), com opção de continuar a original — dois programas escrevendo na mesma conversa podem misturar/perder mensagens.
9. **Dispensar agente:** encerra o processo; a conversa continua no histórico da sala e pode ser reaberta.
10. **Queda de conexão:** sala/servidor fica "offline" (personagens esmaecidos), reconexão automática; nada se perde.

## 7. Estados do agente
Vocabulário do Pixel Agents: **Ativo** (trabalhando) e **Inativo** em três formas — **Terminou**, **Esperando resposta** (pergunta), **Pedido de permissão**. Acrescenta: **Erro** (ex.: limite de uso atingido, falha do processo — a conversa continua retomável), **Dormindo** (processo encerrado por inatividade; transparente) e **Offline** (servidor sem conexão; estado do lado do app).

## 8. Riscos e mitigação
| Risco | Mitigação |
|---|---|
| Claude Code/SDK mudam rápido e quebram algo | SDK fixado no serviço; camada fina de adaptação; atualizar de propósito com teste rápido. |
| SDK não se comportar igual ao VS Code (system prompt, CLAUDE.md, MCP) | Configurar preset `claude_code` + `settingSources`; validar no spike comparando com o VS Code. |
| Termos da Anthropic sobre automação com assinatura | Uso pessoal, binário oficial, login do próprio usuário, app nunca toca em tokens, sem distribuição. |
| Limites de uso do plano com muitos agentes | Erro claro no agente; barras de uso na Fase 2. |
| Mesma conversa aberta no VS Code e no app | Cópia por padrão em conversas recentes; aviso. |
| Servidor mata processos no logout | Detectar e avisar; serviço systemd de usuário na Fase 2. |
| Memória com muitos processos `claude` | Agente ocioso "dorme" após 30 min e retoma sozinho. |
| Hooks/MCP do projeto rodam sem diálogo de confiança via SDK | Só criar salas em pastas confiáveis (as mesmas que o usuário já abre no VS Code); modo "pular permissões" só com confirmação explícita. |
| Fork do Pixel Agents divergir do original | Aceito; manter o código do escritório o mais intacto possível para trazer melhorias pontuais depois. |
| Atualização do serviço com agentes no meio de tarefa | Atualizar só sem turnos ativos; senão adiar e avisar. |
| Agentes rodam como `root` numa worktree git compartilhada com outras pessoas (`/root/orbit-gabriel`) | Testes de edição só em pasta de teste; no uso real, o modo Manual (perguntar antes) é o padrão; a lista de conversas da sala usa `includeWorktrees: false` para não mostrar conversas das worktrees de outras pessoas. |
| Senha de root enviada sem conferir a identidade do servidor (`StrictHostKeyChecking no` no config) | `known_hosts` próprio do app: registra a identidade na 1ª conexão e recusa se mudar, sem alterar o config do usuário. |
| VPS compartilhada com outras pessoas | O app só mexe em `~/.escritorio-ia/` e na pasta de teste; não altera sshd, usuários, senhas, `~/.claude` nem o config SSH; nunca repete senha errada. |

## 9. Escopo por fases

### Fase 0 — Spike de validação (descartável, ~1–2 dias)
Num servidor real do usuário: instalar o serviço via `ssh.exe`, confirmar que o SDK usa o login já existente, rodar uma conversa com streaming até o Windows por túnel, testar `canUseTool`, `setModel`, `setPermissionMode`, `interrupt`, `resume`/`forkSession`, `listSessions`/`getSessionMessages`, e confirmar que o comportamento (system prompt, CLAUDE.md, MCP) bate com o VS Code. Validar também o auxiliar de senha (`SSH_ASKPASS`) com o `ssh.exe` do Windows — o teste de conexão de 2026-11-22 usou o ssh do Git, não o do Windows.

**[Usuário] Onde e quem:** servidor `vps-API`; o builder conecta direto deste PC, pelo `~/.ssh/config` do usuário, e pode gastar um pouco do plano com mensagens curtas.
**[Proposta] Pastas:** `/root/orbit-gabriel` é uma **worktree git** (branch `dev-gabriel`) do repositório `/root/OrbitSender-OrbitChat`, que tem worktrees de outras pessoas (`orbit-jonas`, `orbit-integ`…); trabalho ainda não commitado ali não tem como ser recuperado se um teste o alterar. *(Correção de 2026-11-22: a primeira checagem procurou uma pasta `.git` e concluiu, errado, que não era git.)* Por isso:
- testes em que o agente lê/edita arquivos rodam numa pasta de teste criada para isso, `/root/escritorio-ia-teste`;
- em `/root/orbit-gabriel` só entram os testes de importação: listar as 23 conversas, abrir o histórico e continuar **uma cópia** (`forkSession`) com perguntas que não editam arquivos (modo Plano).

### Fase 1 — Protótipo utilizável
- Servidores do `~/.ssh/config`, instalação automática do serviço, túnel, reconexão, atualização do serviço.
- Login por senha: janela de senha, senha em memória, opção de lembrar criptografada, nunca repetir senha errada; identidade do servidor registrada pelo app (§5.2).
- Salas (servidor + pasta), várias por servidor, no mapa do escritório.
- Agentes: criar, nome, personagem, modelo e modo na criação e durante a conversa, dispensar.
- Chat: resposta formatada em tempo real (markdown, blocos de código com copiar); raciocínio resumido recolhível; cartões de ferramentas (ler, editar com diff inline +/−, criar arquivo, rodar comando com saída, buscar, web, subagentes); permissão (Permitir / Permitir sempre / Negar com motivo); perguntas do Claude com opções; aprovação de plano; botão Parar; barra de contexto; fila de mensagens.
- Modos: Manual, Aceitar edições, Plano, Auto (se disponível no plano do usuário); "Pular permissões" só com confirmação.
- Personagens animados por estado, balões, cartões; toasts do Windows; resumo ao reabrir.
- Agentes continuam com o app fechado; replay sem perda ao reconectar.
- Importar conversas antigas da pasta da sala (inclusive do VS Code), com cópia por padrão se recentes.

**Critérios de aceite do protótipo**
1. Conectar a 2+ servidores reais; serviço instalado sozinho.
2. 3+ salas, incluindo duas no mesmo servidor com pastas diferentes.
3. 2+ agentes por sala, cada um com contexto próprio; modelo escolhido na criação e trocado no meio da conversa; modo trocado.
4. Mandar mensagem e ver resposta formatada em tempo real; aprovar/negar permissão e responder pergunta pelo chat; Parar funciona.
5. Personagem muda conforme o estado; toast aparece quando o usuário não está olhando.
6. Fechar o app no meio de uma tarefa longa, reabrir depois: tarefa concluída, histórico completo, resumo exibido.
7. Importar uma conversa do VS Code e continuá-la.
8. Derrubar a rede / suspender o PC com o app aberto: o app reconecta sozinho, sem pedir a senha de novo e sem perder mensagens.

### Fase 2 — Paridade estendida com o VS Code (ordem a definir depois)
Diff lado a lado; citar arquivos com `@` (busca de arquivos no servidor); colar imagens/anexos; comandos `/` (incluindo comandos e skills do usuário); lista de tarefas do Claude; voltar a um ponto / bifurcar conversa (checkpoints); controle de esforço/raciocínio; abas de chat e janelas destacadas; árvore de subagentes; barras de limite de uso; "modo terminal" (o `claude` em terminal, reaproveitando o terminal do Pixel Agents); expansão automática do escritório; ícone na bandeja e contador na barra de tarefas; SSH com 2FA/código de verificação; serviço systemd de usuário.

## 10. Verificação
- **Testes automáticos** (sem gastar tokens): protocolo, redutores de estado, replay por `seq`, montagem de diffs, ponte de eventos para o escritório; serviço testado com um `query()` falso.
- **Teste E2E** (Playwright, já usado no Pixel Agents) do app contra um serviço falso: criar sala/agente, conversar, permissão, reconexão.
- **Smoke test real opcional** (manual, num servidor do usuário, modelo barato e prompt curto) antes de cada entrega.
- Aceite final: critérios da Fase 1 nos servidores reais do usuário.

## 11. O que fica para o builder
Fronteira exata de reuso do runtime do Pixel Agents; esquemas do protocolo; ferramenta de empacotamento (electron-builder ou Forge); desenho do escritório padrão; valores de tempo (keepalive, espera de reconexão, sono por inatividade); visual de cada tipo de cartão de ferramenta; UX do seletor de pastas; estrutura do repositório (sugestão: monorepo com `app/` Electron, `office-ui/` vindo do Pixel Agents, `service/`, `protocol/` compartilhado).
