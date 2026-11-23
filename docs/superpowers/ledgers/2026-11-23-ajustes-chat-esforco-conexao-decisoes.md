# Ajustes depois do primeiro uso real: chat, esforço e conexão (2026-11-23)

Branch `ajustes/chat-esforco-conexao`. Pedidos do usuário depois de testar o `.exe` da Fase 1:

1. **Conexão:** ao criar uma sala, o app não pedia a senha, e "Novo agente" falhava com "servidor offline".
2. **Fonte do chat:** a fonte do chat é pixelada e atrapalha a leitura; ele quer algo moderno.
3. **Esforço:** quer escolher o "Esforço" por conversa, como no VS Code.

## Causa do problema de conexão

O aceite da Fase 1 semeava `hosts.json` com `needsPassword`, para nunca tentar entrar só com a chave no servidor compartilhado. Por isso o caminho de uma instalação nova ficou sem teste:

- o modal mostrava só "Conectar", que tentava primeiro entrar só com a chave;
- o painel Salas não tinha botão de conexão;
- o único botão de conexão era o chip no canto, coberto pelo painel.

Para destravar o usuário na hora, a marca `{"vps-API":{"needsPassword":true}}` foi gravada no `hosts.json` dele, sem nenhum login no servidor.

## Decisões

- **Ruling A1:** conectar abre o diálogo de senha, a não ser que haja senha lembrada ou um login só com a chave antes (marca nova `keyAuth`). No diálogo, a senha em branco é a escolha explícita de entrar só com a chave.
  - Por quê: o usuário esperava ver o pedido de senha, e um servidor desconhecido não recebe tentativa sem clique.
  - Custo se errado: quem só usa chave clica uma vez a mais no primeiro login.
- **Ruling A2:** ao abrir, o app só conecta sozinho servidores com uma senha que de fato abre (`vault.get`, não só a entrada do arquivo) ou com `keyAuth`.
  - Por quê: sem isso, um servidor novo com sala, ou uma senha lembrada ilegível, levaria a uma tentativa só com a chave sem clique (achado I2 da revisão, reproduzido pelo caminho "login com Lembrar no diálogo").
  - Custo se errado: servidores por chave de instalações antigas, sem marca, precisam de um login manual (em branco) uma vez.
- **Ruling A3:** o esforço vai como `applyFlagSettings({ effortLevel })` na query viva e como `Options.effort` em cada processo novo; o valor fica no registro do agente. `null` (Padrão) volta ao padrão do modelo.
  - Por quê: são as duas vias do SDK 0.3.330 para esforço.
  - Custo se errado: a troca no meio da sessão poderia falhar no CLI real. O chat mostra o erro, e o próximo processo já sobe com o nível escolhido.
- **Ruling A4:** os campos de esforço no protocolo são opcionais e `PROTOCOL_VERSION` continua 1.
  - Por quê: o serviço pode ficar numa versão antiga enquanto a atualização espera um agente terminar, e app novo com serviço antigo (ou o contrário) não pode quebrar. Sem `effortLevels`, o seletor fica desligado e explica por quê.
- **Ruling A5:** o chat usa a fonte do sistema (Segoe UI) e Cascadia Mono no código, com tamanhos de leitura (14px) e bordas finas, só dentro de `.chat-ui` (`chat/chatTheme.css`). O escritório e os modais continuam pixelados.
- **Ruling A6:** a versão do app continua 0.1.0.
  - Por quê: o atalho do Menu Iniciar aponta para `Escritorio de IAs 0.1.0.exe` e nunca é recriado, então o `.exe` novo substitui o antigo com o mesmo nome. O serviço é atualizado mesmo assim, porque a versão dele leva o hash do código.
- **Ruling A7 (achado I3 da revisão, adiado):** um servidor por chave que falha no login uma vez fica marcado `needsPassword` e não oferece mais "tentar só com a chave".
  - Por quê: o problema já existia, os servidores do usuário usam senha, e a correção pede um caminho novo de login que deve ser desenhado com calma.
  - Saída hoje: apagar a marca do servidor em `%APPDATA%\escritorio-ia\hosts.json`.

## Achados da revisão corrigidos

- **I1:** trechos coloridos do código (`span.hljs-*`) saíam em Segoe UI. Agora `pre *` e `code *` são monoespaçados; conferido no Edge sem janela.
- **I2:** ver Ruling A2.
- **I4:** depois de o serviço atualizar com o chat fechado, o seletor de esforço ficava desligado até reiniciar o app. Agora o `host.info` é pedido de novo quando a versão do serviço muda, uma vez por versão vista.
- **M1:** o seletor desligado diz o motivo: carregando, serviço antigo ou modelo sem esforço.
- **M2:** um nível escolhido pode voltar ao Padrão mesmo num modelo sem esforço.
- **M8:** comentário sobre o `--chat-mono` repetido.

## Menores adiados

- **M3:** "Padrão" num processo novo segue o `effortLevel` do `~/.claude/settings.json` do servidor, se houver. "Padrão" escolhido no meio da sessão vai ao padrão do modelo.
- **M4:** se o CLI recusar a troca (modelo, modo ou esforço), o registro e o aviso mostram o valor novo até o próximo processo. Mesmo comportamento de antes para modelo e modo.
- **M5:** um servidor por chave de uma instalação antiga não conecta sozinho até o primeiro login manual em branco.
- **M6:** uma senha digitada sem "Lembrar" e ainda na memória faz o diálogo aparecer com a dica da chave, embora em branco ele use essa senha.
- **M7:** um clique sem tentativa (estado `auth_required` sem senha) apaga a marca `blocked`. Comportamento antigo.

## Verificação

- **Testes:** raiz 403 passaram e 2 foram pulados; escritório 9/9; tela 585/585.
- **Tipos:** `npm run typecheck` e `tsc -b` do webview passam sem erro.
- **Visual:** página temporária só com o chat, fotografada no Edge sem janela (`playwright-core`), com a fonte e o seletor de esforço medidos.
- **Não verificado no servidor real:** a troca de esforço no CLI real. O serviço do `vps-API` estava em uso pelo app do usuário, e um teste ali reiniciaria o serviço e mostraria agentes de teste no escritório dele.
