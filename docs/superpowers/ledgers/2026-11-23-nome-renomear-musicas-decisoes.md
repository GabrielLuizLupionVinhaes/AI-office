# Nome acima do agente, renomear e músicas: decisões (2026-11-23)

O desenho está em `docs/superpowers/specs/2026-11-23-nome-renomear-musicas-design.md`. O usuário escolheu a opção C para as músicas (climas novos + "Minhas músicas") e aceitou as propostas de rótulo e de renomear.

## Decisões

- **Ruling B1:** as trilhas de Zelda, Super Mario World, Top Gear e Sonic não entram no app: nem baixadas, nem incluídas, nem recriadas nota por nota.
  - Por quê: são da Nintendo, da Sega e da Kemco.
  - No lugar: climas originais no espírito de 16 bits, e a estação que toca arquivos do próprio usuário.
- **Ruling B2:** o nome da conversa é montado na tela (`chat.keyOf` + `chat.summaryOf` + `chat.onAgentSummary`), sem mudar o servidor do Pixel Agents.
  - Custo se errado: um personagem cujo `keyOf` falha fica sem plaquinha até a próxima mudança da lista de agentes.
- **Ruling B3:** a plaquinha some quando o painel completo aparece (mouse em cima ou selecionado). O painel ganha o nome na primeira linha. Sub-agentes não têm plaquinha.
- **Ruling B4:** renomear é um pedido do protocolo (`agent.rename`), e o nome fica no registro do agente no serviço.
  - Por quê: sobrevive a reinstalar o app e vale em qualquer PC.
  - Custo: o serviço do servidor é atualizado de novo, na próxima conexão sem agentes trabalhando.
  - Até lá, o chat explica que aquele servidor ainda não sabe renomear.
- **Ruling B5:** os climas novos entram no fim da lista, com rótulos em português (Aventura, Plataforma, Corrida, Velocidade).
  - Os códigos e as músicas fixadas dos climas antigos continuam idênticos.
  - O modo Auto não os escolhe (peso 0, como o Arcade).
  - O andamento do clima Velocidade ficou em 118–128 BPM, para as músicas passarem de 2 minutos como as outras. A sensação de velocidade vem dos arpejos em semicolcheias.
- **Ruling B6:** "Minhas músicas" toca pelo esquema `escritorio-music://track/<n>`, com o número da última listagem.
  - O processo principal confere de novo cada arquivo na entrega: mesmo diretório, extensão de áudio, arquivo comum sem seguir links (`lstat`).
  - A resposta leva `no-store`.
  - A CSP ganha só `media-src 'self' escritorio-music:`. Pelo `connect-src`, `fetch` nesse esquema continua bloqueado.
  - `music:chooseFolder` ignora os argumentos da página: a pasta vem do seletor do Windows.
- **Ruling B7:** a estação e o rádio sintetizado nunca tocam juntos.
  - Escolher a estação pausa o rádio. Se ele tocava, a estação começa no lugar dele.
  - Escolher um clima sai da estação. Se ela tocava, o rádio continua.
  - Esconder o player, por qualquer caminho, pausa a estação.
  - O volume é o do rádio, com a mesma curva (posição ao quadrado).

## Revisão independente (2 importantes, 13 menores)

### Corrigidos

- **I1:** esconder o player pelas configurações do escritório deixava a estação tocando. Agora ela acompanha o `hidden` do rádio.
- **I2:** com a estação escolhida na abertura anterior, o player mostrava "Lendo a pasta…" até um clique. Agora a pasta é lida na abertura.
- **M1:** o rádio pausa pelo estado interno do motor (`officeRadio.pause()`, marcado `escritorio-ia:`), não pelo snapshot.
- **M2:** sair da estação enquanto a pasta era lida não a liga mais depois.
- **M3:** Play e Pausa rápidos não pulam mais a faixa.
- **M5:** um serviço antigo recusando o renomear mostra uma mensagem clara em português.
- **M6:** o cabeçalho do chat tem chave por agente, então um campo de nome aberto não passa para outro agente.
  - A primeira tentativa usou a mesma chave do `Fragment` irmão. As chaves repetidas deixavam o cabeçalho antigo na tela.
  - O teste pegou isso. A chave agora é `cabecalho:<agente>`.
- **M8:** o nome no topo do chat é um botão, alcançável pelo teclado.
- **M10:** a plaquinha não promete mais uma dica que nunca aparece.
- **M11:** `lstat` na entrega e `cache-control: no-store`.
- **M13:** os nomes de música "Pole Position" e "Mundo n-m" viraram "Primeira Fila" e "Fase n".

### Menores adiados

- **M4:** arquivos postos na pasta depois só entram ao abrir as configurações do rádio, que listam de novo.
- **M7:** um nome com mais de 60 caracteres, criado antes do limite, abre o campo maior que o limite. Salvar sem encurtar é recusado.
- **M9:** plaquinhas de agentes em mesas vizinhas podem se sobrepor no zoom mínimo (não visto na tela).
- **M12:** a listagem da pasta é síncrona: uma pasta de rede lenta trava o app enquanto lista. Acima de 500 faixas, o resto é ignorado sem aviso.

## Verificação

- **Testes:** raiz 417 passaram e 2 foram pulados; escritório 9/9; tela 624/624.
- **Tipos:** `npm run typecheck` e o `tsc -b` do webview passam.
- **Plaquinha e painel:** vistos no Edge sem janela, com dois agentes falsos.
- **Música no Electron real** (janela escondida, dados temporários, sem salas e portanto sem conexão a servidor):
  - um WAV gerado na hora tocou por `escritorio-music://track/0`;
  - número inexistente, `../`, caminho codificado e outro host deram erro (404);
  - `fetch` no esquema foi bloqueado pela CSP;
  - o painel mostrou os climas novos, a pasta e "1 faixa", e o player mostrou a faixa tocando.
- **Não verificado:**
  - mp3 longo (barra de progresso), m4a com o índice no fim e arquivos muito grandes: a resposta não tem `Content-Length` nem suporte a `Range`;
  - o seletor de pastas do Windows na tela.
