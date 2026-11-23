// O roteiro, em texto (para o --dry e o README): o que cada passo faz e o que ele confere.
import { MESSAGES, REMOTE, ROOMS } from './config.mjs';

export const PLAN = [
  {
    step: 1,
    title: 'Conectar',
    actions: [
      'abre o app empacotado com a janela escondida, APPDATA/LOCALAPPDATA temporários e o known_hosts já confiável',
      'no + do escritório, "+ Directory" (modal Nova sala), escolhe o servidor: o modal pede a senha (hosts.json semeado com "precisa de senha", nenhuma tentativa só com a chave)',
      '"Informar a senha", digita a senha (Lembrar desmarcado) e Conectar',
    ],
    asserts: ['o chip do servidor na barra fica "conectado" em até 3 min', 'nenhum diálogo de senha volta a aparecer'],
  },
  {
    step: 2,
    title: 'Salas',
    actions: [
      `no mesmo modal: Digitar caminho ${ROOMS.teste.path}, Usar caminho, nome ${ROOMS.teste.name}, Salvar`,
      `de novo pelo +: servidor, ${ROOMS.orbit.path}, nome ${ROOMS.orbit.name}, Salvar`,
    ],
    asserts: ['o painel Salas lista as duas salas com o servidor e a pasta certos'],
  },
  {
    step: 3,
    title: 'Agentes e tarefa com arquivo',
    actions: [
      `Salas → ${ROOMS.teste.name} → Novo agente, duas vezes (A e B)`,
      `no chat de A: "${MESSAGES.fileTask}"`,
      'no cartão de permissão: Permitir',
    ],
    asserts: [
      'dois cartões de agente novos no escritório e o chat do segundo (B) aberto',
      'cartão de permissão; depois o cartão da ferramenta (Write/Edit) com diff e o fim do turno sem erro',
    ],
  },
  {
    step: 4,
    title: 'Modelo e modo',
    actions: ['no chat de A: modelo Sonnet e modo Plano'],
    asserts: ['os seletores do cabeçalho mostram Sonnet e Plano depois da confirmação do serviço (e continuam assim)'],
  },
  {
    step: 5,
    title: 'Aviso com o chat fechado',
    actions: [
      'fecha a gaveta; abre o chat de B, envia e fecha a gaveta logo em seguida',
      `mensagem: "${MESSAGES.fileTaskB}"`,
      'depois reabre o chat de B e clica Negar (repete o Negar se o agente tentar outra ferramenta)',
    ],
    asserts: [
      'uma linha "NOTIFY permission …" no registro (evento show do Electron) sem "NOTIFY_FAILED permission", ou "NOTIFY_FAILED permission" mais "FLASH permission" (a barra de tarefas piscou no lugar do aviso do Windows), depois do envio',
      'o pedido fica "Negado", o turno termina e nenhuma ferramenta que escreve terminou sem erro',
    ],
  },
  {
    step: 6,
    title: 'Resumo de ausência e histórico',
    actions: [
      `no chat de A: modo Manual; envia "${MESSAGES.count300}"`,
      'assim que o texto começa a chegar, fecha o app pelo caminho normal (app.quit)',
      'espera (90 s por padrão) e reabre com a mesma pasta temporária; o chip pede a senha de novo; digita e Conectar',
    ],
    asserts: [
      'a senha não foi lembrada (chip "precisa de senha"; sem passwords.json do servidor)',
      'uma linha "AWAY …terminou/terminaram…" no registro e a faixa no escritório',
      'no chat de A, a última resposta tem 300 e todos os números de 1 a 300 em ordem',
    ],
  },
  {
    step: 7,
    title: 'Conversa antiga, em cópia, no modo Plano',
    actions: [
      `(o controlador cria antes a referência: ${REMOTE.createReference})`,
      `Salas → ${ROOMS.orbit.name} → Conversas antigas; escolhe pela regra P4-R8 (a mais recente com menos de 5 MB, senão a menor)`,
      '"Abrir uma cópia", sempre explícito; nunca repete a importação (prazo de 180 s do app + espera extra)',
      `no chat novo: modo Plano primeiro, depois "${MESSAGES.lastTopic}"`,
    ],
    asserts: [
      'o padrão sugerido é registrado (cópia se recente); um agente novo abre',
      'o modo Plano confirmado antes do envio; uma resposta; nenhum cartão de permissão',
      `o controlador confere depois: ${REMOTE.findNewer}`,
    ],
  },
  {
    step: 8,
    title: 'Queda do túnel',
    actions: [
      `no chat de A: "${MESSAGES.count200}"`,
      'com o texto chegando, encerra só o ssh.exe do túnel do app (-N, -L 127.0.0.1: e o known_hosts temporário)',
    ],
    asserts: [
      'o chip passa por "reconectando…" e volta a "conectado" sem pedir senha',
      'a resposta chega completa, de 1 a 200 sem buracos',
    ],
  },
  {
    step: 9,
    title: 'Limpeza',
    actions: [
      'fecha pelo escritório (× do cartão) cada agente criado nesta execução',
      'fecha o app; imprime o comando de limpeza no servidor; apaga a pasta temporária',
    ],
    asserts: ['os cartões dos agentes criados somem; o app sai sozinho', `comando para o controlador: ${REMOTE.cleanup}`],
  },
];

/** As linhas do --dry. */
export function planLines(only = null) {
  const lines = [];
  for (const p of PLAN) {
    if (only && !only.includes(p.step)) continue;
    lines.push(`PASSO ${p.step} ${p.title}`);
    for (const a of p.actions) lines.push(`  faz: ${a}`);
    for (const a of p.asserts) lines.push(`  confere: ${a}`);
  }
  return lines;
}
