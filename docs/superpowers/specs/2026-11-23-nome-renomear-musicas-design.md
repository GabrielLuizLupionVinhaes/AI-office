# Nome acima do agente, renomear conversa e músicas (design curto)

Data: 2026-11-23. Pedido do usuário depois de usar o app. Ele aprovou a opção C para as músicas e as propostas de rótulo e de renomear ("vamos de opção C!").

## Intenção

- **Nome à vista:** o usuário reconhece cada bonequinho pela conversa ("Campanhas") sem precisar selecionar.
- **Renomear:** ele dá nomes às conversas.
- **Música:** o escritório tem o clima dos jogos de 16 bits de que ele gosta (Zelda, Super Mario World, Top Gear, Sonic).

## Restrição: direitos autorais

As trilhas desses jogos são da Nintendo, da Sega e da Kemco. O app não baixa, não distribui e não recria essas melodias. Por isso a escolha foi a opção C:

- **A:** o rádio toca arquivos que o usuário já tem, numa pasta escolhida por ele;
- **B:** climas novos com músicas originais no espírito de 16 bits.

## Abordagens consideradas (música)

| Opção | Como funciona | Troca |
|---|---|---|
| A. Minhas músicas | Arquivos do usuário numa pasta. | São as faixas de verdade, mas exigem os arquivos. |
| B. Climas novos no compositor do rádio | Músicas originais compostas na hora. | Sem arquivos, mas não são as faixas dos jogos. |
| **C. A e B (escolhida)** | As duas juntas. | B dá o clima na hora; A toca as originais se ele as tiver. |

## Desenho

### 1. Plaquinha com o nome

- Cada agente remoto que não está selecionado nem com o mouse em cima mostra, acima da cabeça, uma plaquinha só com o nome da conversa.
- O estilo é o pixel do escritório, e nomes longos são cortados com "…".
- Com o mouse em cima ou selecionado aparece o painel completo de sempre, que passa a ter o nome na primeira linha, acima da ação e da sala.
- **Balões:** o de permissão e o de concluído continuam aparecendo, e a plaquinha fica acima deles.
- **Subagentes:** não ganham plaquinha.
- **De onde vem o nome:** da tela, com `chat.keyOf` + `chat.summaryOf` e os resumos que já chegam por `chat.onAgentSummary`. Nada muda no servidor do Pixel Agents.

### 2. Renomear

- **Onde:** clicando no nome no topo do chat, ele vira um campo de texto. Enter ou sair do campo salva, Esc cancela. Nome vazio ou igual ao atual não envia nada.
- **Regra do nome:** 1 a 60 caracteres, sem espaços nas pontas e sem caracteres de controle.
- **Protocolo:** `agent.rename { agentId, name }`.
  - O serviço grava o nome no registro do agente e avisa com `agent_updated`.
  - O app repassa o resumo, e o chat, a plaquinha e os avisos mudam juntos.
- **Serviço antigo:** um serviço sem o pedido recusa, e o chat mostra o erro.
- **App:** o canal do chat aceita `agent.rename` do próprio agente.

### 3. Climas novos (B)

- **Climas:** Aventura, Plataforma, Corrida e Velocidade, como parâmetros do compositor (escala, andamento, bateria, baixo, arpejos).
- **Rótulos:** em português, como combinado com o usuário.
- **Lista:** entram no fim, então os códigos de música existentes continuam valendo.
- **Modo Auto:** não os escolhe sozinho (peso 0, como o Arcade). Só tocam quando o usuário escolhe.

### 4. Minhas músicas (A)

- **Configurações do rádio:**
  - a estação "Minhas músicas" aparece na lista de climas;
  - o botão "Escolher pasta…" abre o seletor de pastas do Windows;
  - a pasta escolhida aparece na tela;
  - fica gravada em `%APPDATA%\escritorio-ia\music.json`.
- **Arquivos aceitos:** mp3, ogg, wav, m4a e flac direto na pasta, sem subpastas. Até 500 faixas. O título é o nome do arquivo sem a extensão.
- **Tocar:**
  - toca em ordem aleatória, com o mesmo Play/Pausa, Próxima e volume do rádio;
  - o player mostra o título da faixa;
  - sem pasta ou sem faixas, a estação explica o que fazer.
- **Segurança:**
  - o processo principal só entrega arquivos que estão na lista da pasta escolhida, por id;
  - a página nunca manda caminho;
  - a CSP ganha só o necessário para tocar esse áudio.

## Fora do escopo

- Baixar ou incluir qualquer música de terceiros.
- Playlists, subpastas, capas.
- Renomear pelo próprio bonequinho no escritório.

## Ordem de construção

1. Renomear: protocolo, serviço, app e cabeçalho do chat. É a parte que mexe no servidor: testes do serviço primeiro.
2. Plaquinha.
3. Climas novos.
4. Minhas músicas.
5. Uma revisão independente de tudo, com atenção ao serviço e à entrega dos arquivos de música.
6. `.exe` novo, no mesmo nome (o atalho do Menu Iniciar continua valendo).
