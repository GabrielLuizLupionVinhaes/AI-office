# Roteiro automático do aceite da Fase 1

`tools/acceptance/run.mjs` dirige o app empacotado pelo Playwright (Electron) com a janela escondida e cumpre os critérios
1–8 da Task 8 do Plano 4 no servidor real. Os avisos do Windows aparecem normalmente: eles fazem parte do teste.

## Antes de rodar

1. Gerar o executável: `npm run dist -w @escritorio-ia/app`. O roteiro usa
   `app/release/win-unpacked/Escritorio de IAs.exe`, que tem o mesmo asar e os mesmos fuses do portátil. O portátil se
   reabre sozinho, por isso o Playwright não consegue se ligar a ele.
2. `npm install`: instala o `playwright-core`, que já vem fixado nas devDependencies. O Electron dispensa o download de
   navegador.
3. No servidor, as pastas `/root/escritorio-ia-teste` e `/root/orbit-gabriel` precisam existir.
4. No servidor, logo antes de rodar, criar a referência do passo 7:
   `mkdir -p ~/.escritorio-ia && touch ~/.escritorio-ia/aceite-inicio`.
   Para criá-la só na hora do passo 7, defina `ESCRITORIO_ACCEPT_STEP7_GATE` (veja abaixo).
5. Conferir: `node tools/acceptance/run.mjs --dry` deve terminar com `DRY OK`. Esse modo não abre nada e não lê a senha.

## Rodar

No Git Bash, na raiz do repositório, com a senha só no ambiente:

```
ESCRITORIO_SSH_PW='<senha>' node tools/acceptance/run.mjs
```

A execução leva de 20 a 30 minutos, então é melhor rodá-la em segundo plano e acompanhar a saída. O código de saída é
`0` com os 9 passos OK, `1` com alguma falha e `2` quando nada foi aberto (senha ausente, executável ausente, configuração
inválida).

`node tools/acceptance/run.mjs --attach-check` abre o app escondido numa pasta temporária, sem senha e sem conectar.
Ele acha a barra de servidores, abre o painel Salas e o modal Nova sala (escolhe o servidor, mas não clica em nada que
conecte), confere o filtro do túnel contra os `ssh.exe` do PC e fecha o app pelo caminho normal.

### Só alguns passos (`--only`)

`node tools/acceptance/run.mjs --only 1,2,3,5,9` roda só esses passos, na ordem (também vale com `--dry`, que então
mostra só o plano deles). A lista precisa estar em ordem crescente, sem repetição, de 1 a 9, e incluir o que cada passo
exige: 2 pede o 1; 3, 4, 5, 6 e 8 pedem 1, 2 e 3; 7 pede 1 e 2. Uma lista inválida é recusada antes de abrir qualquer
coisa. A limpeza do passo 9 sempre roda no fim (fecha agentes e o app); sem o 9 na lista ela só não conta como passo.

### Variáveis

| Variável | Padrão | Uso |
|---|---|---|
| `ESCRITORIO_SSH_PW` | obrigatória na execução completa | Senha do servidor. Lida uma vez, tirada do ambiente do roteiro e digitada no diálogo |
| `ESCRITORIO_ACCEPT_HOST` | `vps-API` | Alias do `~/.ssh/config` |
| `ESCRITORIO_ACCEPT_EXE` | `app/release/win-unpacked/Escritorio de IAs.exe` | Executável |
| `ESCRITORIO_ACCEPT_TEMP` | `%TEMP%` | Onde fica a pasta `escritorio-aceite-*`. Precisa ser um caminho só com ASCII |
| `ESCRITORIO_ACCEPT_KNOWN_HOSTS` | `%LOCALAPPDATA%\escritorio-ia\cli\known_hosts` | known_hosts já confiável (Fase 0/Plano 2), copiado para a pasta temporária |
| `ESCRITORIO_ACCEPT_AWAY_WAIT_S` | `90` | Espera do passo 6 entre fechar e reabrir o app |
| `ESCRITORIO_ACCEPT_STEP7_GATE` | não definida | Caminho absoluto de um arquivo local. Antes do passo 7 o roteiro imprime `PASSO 7 · aguardando …` e espera esse arquivo existir (até 30 min). Assim dá para criar a referência no servidor e depois o arquivo |

### O ambiente do app

- `APPDATA` e `LOCALAPPDATA` apontam para a pasta temporária. Assim `rooms.json`, `hosts.json`, `passwords.json`,
  `known_hosts`, o askpass e o perfil do Chromium ficam isolados dos dados reais.
- `ESCRITORIO_HIDDEN_WINDOW=1` faz a janela nunca aparecer. Fora isso o app é o normal, conexão automática inclusa.
- `ESCRITORIO_ACCEPTANCE_LOG=<temp>\acceptance.log` grava uma linha `NOTIFY <tipo> <texto>` por aviso mostrado (evento
  `show` do Electron), uma linha `AWAY <texto>` por resumo de ausência, `NOTIFY_FAILED <tipo> <erro>` quando o Windows
  recusa o aviso (ex.: avisos desligados) e `FLASH <tipo>` quando a barra de tarefas pisca no lugar dele.
- O ambiente do app não leva `ELECTRON_RUN_AS_NODE`, `ESCRITORIO_SSH_PW` nem `NODE_OPTIONS`.
- O `hosts.json` começa marcando o servidor como "precisa de senha". Com isso o app nunca tenta entrar só com a chave no
  servidor compartilhado: o modal pede a senha direto. Se o modal não pedir a senha, o passo 1 para sem clicar em
  Conectar.
- A página roda com "reduzir movimento" ligado, então painéis e modais abrem sem animação. Os cliques usam
  `HTMLElement.click()` nos elementos marcados com `data-testid`, e nada depende de a janela estar na tela.

## Saída

O console mostra só estas linhas:
- `PASSO <n> OK` ou `PASSO <n> FALHOU <motivo>`;
- `PASSO <n> · …`, com contagens e o andamento;
- as linhas do registro de aceite (`NOTIFY …`, `AWAY …`);
- `COMANDO <o quê>: <comando>`, que o controlador roda no servidor;
- `RESUMO <ok>/9 passos OK`.

A senha nunca aparece: toda linha passa por um filtro que a troca por `<senha>`. O token do escritório e qualquer
`token=` também são cortados, e nenhuma URL do escritório é impressa.

## O que cada passo confere

`--dry` imprime o plano completo. Em resumo:

1. **Conectar**: no modal Nova sala (pelo `+` → `+ Directory`), o servidor pede a senha. A senha é digitada com
   Lembrar desmarcado e o chip fica `conectado` em até 3 min. Senha recusada, chave do servidor diferente ou erro
   encerram o passo na hora, sem nova tentativa.
2. **Salas**: cria `teste` (`/root/escritorio-ia-teste`) e `orbit` (`/root/orbit-gabriel`) por "Digitar caminho" e
   confere as duas no painel Salas.
3. **Agentes e arquivo**: dois `Novo agente` em `teste` geram dois cartões novos, e o chat aberto é o do segundo. No
   chat de A, o cartão de permissão recebe Permitir. O passo então confere o cartão de Write/Edit com diff e o fim do
   turno sem erro. Um pedido extra é negado.
4. **Modelo e modo**: em A, escolhe Sonnet e Plano e confere que o cabeçalho mostra os dois depois da confirmação do
   serviço e continua mostrando 2 s depois.
5. **Aviso**: envia a B com a gaveta fechada logo em seguida e espera `NOTIFY permission …` sem `NOTIFY_FAILED permission` (ou `NOTIFY_FAILED permission` seguido de `FLASH permission`, quando o Windows está com os avisos desligados). Depois reabre B e clica
   Negar (repete o Negar se o agente tentar outra ferramenta). Nenhuma ferramenta que escreve pode ter terminado sem
   erro.
6. **Ausência**: em A (Manual), envia a contagem até 300. Com o texto chegando, fecha o app por `app.quit()`, espera e
   reabre. O chip pede a senha de novo, pois ela não foi lembrada. O passo espera `AWAY …terminou/terminaram…` e a faixa
   no escritório, e confere que o histórico de A conta de 1 a 300 sem buracos.
7. **Conversa antiga**: em `orbit`, escolhe a conversa pela regra P4-R8 (a mais recente com menos de 5 MB, senão a
   menor da primeira página). Registra o padrão sugerido e clica `Abrir uma cópia` uma vez só. Um aviso
   "Ainda importando…" só prolonga a espera, sem nova importação. No chat novo, muda para Plano antes de perguntar,
   espera uma resposta e confere que nenhum cartão de pedido aparece. Um pedido inesperado nunca é aprovado: o agente
   é parado.
8. **Queda**: em A, envia a contagem até 200. Com o texto chegando, encerra só o `ssh.exe` do túnel do app, ou seja,
   o processo com `-N`, `-L 127.0.0.1:` e o `known_hosts` da pasta temporária (encerra só se houver exatamente um).
   O chip deve passar por `reconectando…` e voltar a `conectado` sem diálogo de senha, e a resposta deve chegar de 1 a
   200 sem buracos.
9. **Limpeza**: roda sempre, também depois de uma falha. Fecha pelo `×` do cartão cada agente criado nesta execução,
   fecha o app, imprime o comando de limpeza e apaga a pasta temporária. Um agente que não fechou sai como `COMANDO`
   para `node tools/service-cli.mjs close <agentId>`.

## Comandos no servidor (o controlador roda)

- Antes do passo 7: `mkdir -p ~/.escritorio-ia && touch ~/.escritorio-ia/aceite-inicio`
- Depois do passo 7, a saída deve vir vazia:
  `find /root/orbit-gabriel -newer ~/.escritorio-ia/aceite-inicio -not -path '*/.git/*' -print`. Sem o filtro do
  `.git`, o `git status` do VS Code pode aparecer na lista.
- Passos 3 e 5: `cat /root/escritorio-ia-teste/aceite-fase1.txt` deve mostrar `ok`, e
  `test ! -e /root/escritorio-ia-teste/aceite-b.txt && echo aceite-b.txt ausente`.
- Limpeza:
  `rm -f /root/escritorio-ia-teste/aceite-fase1.txt /root/escritorio-ia-teste/aceite-b.txt ~/.escritorio-ia/aceite-inicio`

## Cuidados

- Não clique nos avisos do Windows durante a execução. A janela continua escondida, mas o clique abre aquele chat
  e muda o chat aberto que o roteiro está usando.
- Com Ctrl+C o Playwright encerra o app e os filhos dele. A pasta temporária, impressa no início
  (`ACEITE … pasta temporária …`), fica para trás e precisa ser apagada à mão. Agentes criados até ali continuam no
  servidor.
- O roteiro nunca toca o `%APPDATA%\escritorio-ia` real nem o `~/.claude`. Ele só lê o `~/.ssh/config`, como o app.
