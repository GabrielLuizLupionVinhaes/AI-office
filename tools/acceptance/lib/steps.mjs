// Os nove passos do aceite da Fase 1 (acceptance-resolutions.md), sobre o app empacotado com a janela escondida.
// Cada passo lança um erro com o motivo quando algo não confere; `need()` pula o passo quando falta o que um passo
// anterior deveria ter deixado (agente, sala, conexão).
import * as fs from 'node:fs';

import { launchApp, quitApp, windowsHidden } from './app.mjs';
import { helperEnv, MESSAGES, REMOTE, ROOMS, TIMEOUTS } from './config.mjs';
import {
  answerText, findAwayFinished, findNotify, logLines, longestCountFromOne, pickConversation, sizeLabel, turnAfter,
  WRITING_TOOLS,
} from './text.mjs';
import { killAppTunnel } from './tunnel.mjs';
import {
  abort, chatItems, chipState, chooseOption, closeChat, closeTopModal, drawerState, officeCards, openChat,
  openRoomModal, openRoomsPanel, press, readChipLog, requestButton, roomButton, roomModalState,
  selectOptions, sendMessage, setValue, sleep, stopChipWatch, submitPassword, T, waitUntil, watchChip, cardIdOf,
} from './ui.mjs';

/** O passo não pode rodar: falta algo de um passo anterior. */
export function need(condition, reason) {
  if (!condition) throw new Error(`pulado: ${reason}`);
}

function readLog(ctx) {
  try {
    return logLines(fs.readFileSync(ctx.paths.log, 'utf-8'));
  } catch {
    return [];
  }
}

/** Imprime as linhas novas do registro de aceite (NOTIFY/AWAY). */
export function pumpLog(ctx) {
  const lines = readLog(ctx);
  for (const line of lines.slice(ctx.logPrinted)) ctx.out.raw(line);
  ctx.logPrinted = Math.max(ctx.logPrinted, lines.length);
  return lines;
}

const secondsSince = (t0) => Math.round((Date.now() - t0) / 1000);

/** O hosts.json da pasta temporária marca o servidor como "precisa de senha". */
export function hostMarkedNeedsPassword(ctx) {
  try {
    const marks = JSON.parse(fs.readFileSync(ctx.paths.hostsFile, 'utf-8'));
    return marks?.[ctx.cfg.hostAlias]?.needsPassword === true;
  } catch {
    return false;
  }
}

/** Os estados do chip que só o usuário resolve: a espera pela conexão termina (sem nova tentativa). */
const STUCK_STATES = new Set(['needs_password', 'auth_required', 'host_key_changed', 'unsupported', 'error']);

/**
 * Espera o servidor conectar depois de a senha ser enviada. Senha recusada, chave do servidor diferente ou erro
 * encerram a espera na hora: nada é tentado de novo.
 */
async function waitConnected(ctx, { viaModal }) {
  const { page, cfg } = ctx;
  const t0 = Date.now();
  let left = false;
  let stuck = 0;
  await waitUntil(async () => {
    const chip = await chipState(page, cfg.hostAlias);
    if (chip === 'connected') return true;
    // Antes de sair de "precisa de senha" o estado ainda é o anterior ao envio.
    const step = viaModal ? (await roomModalState(page))?.step ?? null : null;
    const pending = viaModal ? step === 'password' : STUCK_STATES.has(chip);
    if (!pending) left = true;
    if (left && pending) throw abort(`a conexão parou em "${chip ?? step}" (senha recusada ou erro; nenhuma nova tentativa)`);
    if (viaModal && (step === 'connect' || step === 'none')) {
      stuck++;
      if (stuck >= 3) throw abort(`a conexão falhou (estado do modal: ${step})`);
    } else stuck = 0;
    return false;
  }, { timeout: TIMEOUTS.connect, interval: 500, what: 'servidor conectado' });
  ctx.connected = true;
  return secondsSince(t0);
}

/**
 * Espera um agente novo (cartão com chave fora de `known`) com o chat dele aberto: o app abre o chat do agente que
 * ele mesmo lançou, então ele é deste roteiro (nunca um agente de outro cliente na mesma pasta). Um lançamento que
 * estourou o prazo do app continua valendo (o chat abre quando o agente chegar): a espera segue, sem lançar de novo.
 */
async function waitNewAgent(ctx, known, timeout, what) {
  const { page } = ctx;
  let late = false;
  return waitUntil(async () => {
    const error = await page.locator(T('rooms-error')).textContent({ timeout: 200 }).catch(() => null);
    if (error && !/não respondeu a tempo/i.test(error)) throw abort(`${what}: ${error}`);
    if (error && !late) {
      late = true;
      ctx.out.info(ctx.step, 'o app avisa que o serviço demorou; esperando o agente chegar (sem lançar de novo)');
    }
    const fresh = (await officeCards(page)).filter((c) => c.key && !known.has(c.key));
    if (fresh.length === 0) return null;
    const drawer = await drawerState(page);
    const opened = fresh.find((c) => c.key === drawer?.key);
    return opened ? opened.key : null;
  }, { timeout: timeout + TIMEOUTS.importGrace, what });
}

async function launchInRoom(ctx, roomName, known, label) {
  await openRoomsPanel(ctx.page);
  await press(roomButton(ctx.page, roomName, 'room-launch'), `Novo agente em ${roomName}`);
  const key = await waitNewAgent(ctx, known, TIMEOUTS.agentLaunch, `agente ${label} criado com o chat aberto`);
  ctx.created.add(key);
  // O painel fica aberto se o lançamento avisou atraso: fechado aqui, para não cobrir o resto.
  if (await ctx.page.locator(T('rooms-panel')).count()) await closeTopModal(ctx.page);
  return key;
}

/** Os itens do turno da mensagem `text` no chat aberto (null enquanto a mensagem não aparece). */
async function turnItems(ctx, text) {
  return turnAfter(await chatItems(ctx.page), text);
}

/** Espera o texto da resposta começar a chegar no turno de `text`. */
async function waitStreaming(ctx, text) {
  await waitUntil(async () => {
    const items = await turnItems(ctx, text);
    if (!items) return false;
    if (items.some((i) => i.kind === 'chat-turn')) throw abort('o turno terminou antes de o texto ser visto chegando');
    return items.some((i) => i.kind === 'chat-assistant' && i.text.trim() !== '');
  }, { timeout: TIMEOUTS.streamStart, interval: 100, what: 'o texto da resposta começar a chegar' });
}

/**
 * Espera o fim do turno de `text`. `onRequest` decide o que fazer com um pedido aberto que aparecer no caminho
 * (devolve true se respondeu); sem ele, um pedido encerra a espera com erro.
 */
async function waitTurnEnd(ctx, text, { timeout = TIMEOUTS.turn, onRequest } = {}) {
  const handled = new Set();
  return waitUntil(async () => {
    const items = await turnItems(ctx, text);
    if (!items) return null;
    const open = items.find((i) => i.kind === 'request-card' && i.outcome === '' && !handled.has(i.requestId));
    if (open) {
      if (!onRequest) throw abort(`pedido inesperado (${open.requestKind})`);
      if (await onRequest(open)) handled.add(open.requestId);
      return null;
    }
    const turn = items.find((i) => i.kind === 'chat-turn');
    return turn ? items : null;
  }, { timeout, interval: 500, what: 'fim do turno' });
}

/** Se o agente do chat aberto ficou trabalhando ou esperando, para (Parar): o passo seguinte começa limpo. */
async function settleOpenAgent(ctx) {
  try {
    const d = await drawerState(ctx.page);
    if (!d || (d.state !== 'working' && d.state !== 'waiting')) return;
    await press(ctx.page.locator(T('chat-stop')), 'Parar');
    await waitUntil(async () => {
      const s = (await drawerState(ctx.page))?.state;
      return s !== 'working' && s !== 'waiting';
    }, { timeout: 60_000, what: 'agente parado' });
    ctx.out.info(ctx.step, 'agente parado (Parar) depois da falha');
  } catch {
    /* melhor esforço */
  }
}

/**
 * Escolhe no seletor do cabeçalho e espera o cabeçalho mostrar o valor confirmado pelo serviço (o seletor é
 * controlado pelo estado do agente: sem confirmação ele volta ao anterior). `accept` aceita outra forma do mesmo
 * valor (ex.: o serviço guardar o id completo do modelo).
 */
async function confirmSetting(ctx, testId, field, value, label, accept = () => false) {
  await chooseOption(ctx.page.locator(T(testId)), value, label);
  return waitUntil(async () => {
    const d = await drawerState(ctx.page);
    return d && (d[field] === value || accept(d)) ? d : null;
  }, { timeout: TIMEOUTS.settings, what: `${label} confirmado pelo serviço` });
}

// ── Passos ────────────────────────────────────────────────────────────

export async function step1(ctx) {
  const { cfg } = ctx;
  const { app, page } = await launchApp(cfg, ctx.paths);
  ctx.app = app;
  ctx.page = page;
  const win = await windowsHidden(app);
  if (!win.hidden) throw new Error('a janela do app ficou visível');
  ctx.out.info(1, `app aberto (${win.count} janela, escondida)`);

  await openRoomModal(page);
  const modal = await roomModalState(page);
  if (!modal.hosts.includes(cfg.hostAlias)) throw new Error(`o servidor ${cfg.hostAlias} não aparece no modal Nova sala`);
  await chooseOption(page.locator(T('room-host')), cfg.hostAlias, 'servidor no modal');
  const step = await waitUntil(async () => (await roomModalState(page))?.step ?? null, { timeout: 10_000, what: 'estado do servidor no modal' });
  // Só a senha: um "Conectar" aqui seria uma tentativa só com a chave no servidor compartilhado.
  if (step !== 'password') throw new Error(`o modal não pediu a senha (estado "${step}"); nada foi tentado`);
  ctx.out.info(1, 'o modal pede a senha ("Informar a senha")');
  await press(page.locator(T('room-password')), 'Informar a senha');
  await submitPassword(page, ctx.password);
  const s = await waitConnected(ctx, { viaModal: true });
  if (await page.locator(T('password-input')).count()) throw new Error('o diálogo de senha continua aberto');
  ctx.out.info(1, `chip "conectado" em ${s} s`);
}

async function createRoomInModal(ctx, room) {
  const { page, cfg } = ctx;
  if (!(await roomModalState(page))) await openRoomModal(page);
  const st = await roomModalState(page);
  if (st.step === 'choose') await chooseOption(page.locator(T('room-host')), cfg.hostAlias, 'servidor no modal');
  await waitUntil(async () => (await roomModalState(page))?.step === 'browse', { timeout: 15_000, what: 'servidor conectado no modal' });
  await setPath(ctx, room.path);
  await setValue(page.locator(T('room-name')), room.name, 'nome da sala');
  await press(page.locator(T('room-save')), 'Salvar');
  await waitUntil(async () => {
    const m = await roomModalState(page);
    if (m === null) return true;
    if (m.error) throw abort(`a sala ${room.name} não foi salva: ${m.error}`);
    return false;
  }, { timeout: 15_000, what: `sala ${room.name} salva` });
}

async function setPath(ctx, remotePath) {
  const { page } = ctx;
  await setValue(page.locator(T('room-path-input')), remotePath, 'Digitar caminho');
  await press(page.locator(T('room-path-use')), 'Usar caminho');
  await waitUntil(async () => (await roomModalState(page))?.path === remotePath, { timeout: 10_000, what: 'pasta escolhida' });
}

export async function step2(ctx) {
  need(ctx.connected, 'servidor não conectado');
  await createRoomInModal(ctx, ROOMS.teste);
  await openRoomModal(ctx.page);
  await createRoomInModal(ctx, ROOMS.orbit);
  const rows = await openRoomsPanel(ctx.page);
  await closeTopModal(ctx.page);
  for (const room of [ROOMS.teste, ROOMS.orbit]) {
    const row = rows.find((r) => r.name === room.name);
    if (!row) throw new Error(`a sala ${room.name} não está no painel Salas`);
    if (row.host !== ctx.cfg.hostAlias || !row.text.includes(room.path)) {
      throw new Error(`a sala ${room.name} está com servidor/pasta errados`);
    }
    ctx.rooms[room.name] = row.roomId;
  }
  ctx.out.info(2, `salas no painel: ${rows.length}`);
}

export async function step3(ctx) {
  need(ctx.connected && ctx.rooms.teste, 'sala teste ausente');
  const { page } = ctx;
  const known = new Set((await officeCards(page)).map((c) => c.key).filter(Boolean));
  const before = known.size;
  ctx.agents.A = await launchInRoom(ctx, ROOMS.teste.name, known, 'A');
  known.add(ctx.agents.A);
  ctx.agents.B = await launchInRoom(ctx, ROOMS.teste.name, known, 'B');
  const drawer = await drawerState(page);
  if (drawer?.key !== ctx.agents.B) throw new Error('o chat aberto não é o do segundo agente');
  const cards = await officeCards(page);
  const fresh = cards.filter((c) => c.key === ctx.agents.A || c.key === ctx.agents.B);
  if (fresh.length !== 2) throw new Error(`personagens novos: ${fresh.length} (esperado 2)`);
  ctx.out.info(3, `personagens novos: 2 (antes ${before}, agora ${cards.length}); chat de B aberto`);
  ctx.out.info(3, `A = ${ctx.agents.A}; B = ${ctx.agents.B}`);

  await openChat(page, ctx.agents.A);
  try {
    await sendMessage(page, MESSAGES.fileTask);
    const request = await waitUntil(async () => {
      const items = await turnItems(ctx, MESSAGES.fileTask);
      if (!items) return null;
      if (items.some((i) => i.kind === 'chat-turn')) throw abort('o turno terminou sem pedir permissão');
      return items.find((i) => i.kind === 'request-card' && i.requestKind === 'permission' && i.outcome === '') ?? null;
    }, { timeout: TIMEOUTS.request, what: 'cartão de permissão' });
    ctx.out.info(3, 'cartão de permissão; Permitir');
    await press(requestButton(page, request.requestId, 'request-allow'), 'Permitir');
    let extra = 0;
    const items = await waitTurnEnd(ctx, MESSAGES.fileTask, {
      onRequest: async (open) => {
        if (open.requestId === request.requestId) return false; // a resposta ainda está viajando
        // "e não faça mais nada": um segundo pedido é negado.
        await press(requestButton(page, open.requestId, 'request-deny'), 'Negar (pedido extra)');
        extra++;
        return true;
      },
    });
    const first = items.find((i) => i.kind === 'request-card' && i.requestId === request.requestId);
    if (first?.outcome !== 'allowed') throw new Error(`o pedido ficou "${first?.outcome || 'aberto'}" (esperado Permitido)`);
    const tool = items.find((i) => i.kind === 'tool-card' && ['Write', 'Edit', 'MultiEdit'].includes(i.tool));
    if (!tool) throw new Error(`nenhum cartão de Write/Edit no turno (ferramentas: ${items.filter((i) => i.kind === 'tool-card').map((i) => i.tool).join(', ') || 'nenhuma'})`);
    if (!tool.hasDiff) throw new Error(`o cartão de ${tool.tool} não mostra o diff`);
    if (!tool.done || tool.error) throw new Error(`o cartão de ${tool.tool} terminou com erro ou sem resultado`);
    const turn = items.find((i) => i.kind === 'chat-turn');
    if (turn.error) throw new Error('o turno terminou com erro');
    ctx.out.info(3, `cartão de ${tool.tool} com diff; turno concluído${extra ? ` (${extra} pedido(s) extra negado(s))` : ''}`);
    ctx.out.cmd('conferir o arquivo (deve mostrar ok)', REMOTE.checkFile);
  } catch (error) {
    await settleOpenAgent(ctx);
    throw error;
  }
}

export async function step4(ctx) {
  need(ctx.connected && ctx.agents.A, 'agente A ausente');
  const { page } = ctx;
  await openChat(page, ctx.agents.A);
  await waitUntil(async () => {
    const d = await drawerState(page);
    return d && !d.modelDisabled && !d.modeDisabled;
  }, { timeout: TIMEOUTS.settings, what: 'seletores habilitados (host.info)' });
  const sonnet = (await selectOptions(page.locator(T('chat-model')))).find((o) => /sonnet/i.test(o.label) && !o.disabled);
  if (!sonnet) throw new Error('nenhum modelo Sonnet no seletor');
  const before = (await drawerState(page)).model;
  const isSonnet = (d) => d.model !== before && /sonnet/i.test(`${d.model} ${d.modelLabel}`);
  await confirmSetting(ctx, 'chat-model', 'model', sonnet.value, 'modelo Sonnet', isSonnet);
  await confirmSetting(ctx, 'chat-mode', 'mode', 'plan', 'modo Plano');
  await sleep(2000);
  const d = await drawerState(page);
  if (!(d.model === sonnet.value || isSonnet(d)) || d.mode !== 'plan') {
    throw new Error('o cabeçalho voltou ao modelo/modo anterior');
  }
  ctx.out.info(4, `cabeçalho: modelo "${d.modelLabel.trim()}", modo Plano`);
}

export async function step5(ctx) {
  need(ctx.connected && ctx.agents.B, 'agente B ausente');
  const { page } = ctx;
  await closeChat(page);
  const from = pumpLog(ctx).length;
  await openChat(page, ctx.agents.B);
  await sendMessage(page, MESSAGES.fileTaskB);
  await waitUntil(async () => (await turnItems(ctx, MESSAGES.fileTaskB)) !== null, { timeout: 15_000, what: 'mensagem enviada' });
  await closeChat(page);
  ctx.out.info(5, 'mensagem enviada a B e gaveta fechada');
  const line = await waitUntil(() => {
    const lines = pumpLog(ctx);
    const failed = lines.slice(from).find((l) => l.startsWith('NOTIFY_FAILED permission '));
    if (failed) throw abort(`o Windows recusou o aviso: ${failed}`);
    return findNotify(lines, 'permission', from);
  }, { timeout: TIMEOUTS.notify, interval: 500, what: 'linha NOTIFY permission no registro' });
  ctx.out.info(5, `aviso mostrado: ${line}`);

  await openChat(page, ctx.agents.B);
  try {
    let denied = 0;
    const items = await waitTurnEnd(ctx, MESSAGES.fileTaskB, {
      onRequest: async (open) => {
        if (open.requestKind !== 'permission') throw abort(`pedido inesperado (${open.requestKind})`);
        await press(requestButton(page, open.requestId, 'request-deny'), 'Negar');
        denied++;
        return true;
      },
    });
    const requests = items.filter((i) => i.kind === 'request-card');
    if (requests.length === 0 || denied === 0) throw new Error('nenhum pedido de permissão para negar');
    if (requests.some((r) => r.outcome !== 'denied')) throw new Error('um pedido não ficou "Negado"');
    const wrote = items.find((i) => i.kind === 'tool-card' && WRITING_TOOLS.has(i.tool) && i.done && !i.error);
    if (wrote) throw new Error(`a ferramenta ${wrote.tool} terminou sem erro depois do Negar`);
    ctx.out.info(5, `Negar: ${denied} pedido(s); nada foi escrito pelo agente`);
    ctx.out.cmd('conferir que aceite-b.txt não existe', REMOTE.checkNoB);
  } catch (error) {
    await settleOpenAgent(ctx);
    throw error;
  }
}

export async function step6(ctx) {
  need(ctx.connected && ctx.agents.A, 'agente A ausente');
  const { cfg } = ctx;
  let page = ctx.page;
  const problems = [];

  await openChat(page, ctx.agents.A);
  await confirmSetting(ctx, 'chat-mode', 'mode', 'default', 'modo Manual');
  await sendMessage(page, MESSAGES.count300);
  await waitStreaming(ctx, MESSAGES.count300);
  ctx.out.info(6, 'texto chegando; fechando o app (app.quit)');
  const quit = await quitApp(ctx.app);
  ctx.app = null;
  ctx.page = null;
  ctx.connected = false;
  if (!quit.graceful) problems.push('o app não saiu pelo caminho normal a tempo (encerrado à força)');
  ctx.out.info(6, `app fechado; esperando ${Math.round(cfg.awayWaitMs / 1000)} s`);
  await sleep(cfg.awayWaitMs);

  // O app guarda no hosts.json que o servidor pede senha. Se a marca tivesse sumido, a conexão automática tentaria
  // entrar só com a chave no servidor compartilhado: ela é reposta antes de reabrir, e a falha fica registrada.
  if (!hostMarkedNeedsPassword(ctx)) {
    problems.push('o hosts.json perdeu a marca "precisa de senha" (reposta antes de reabrir)');
    fs.writeFileSync(ctx.paths.hostsFile, `${JSON.stringify({ [cfg.hostAlias]: { needsPassword: true } })}\n`);
  }

  const from = pumpLog(ctx).length;
  const { app, page: page2 } = await launchApp(cfg, ctx.paths);
  ctx.app = app;
  ctx.page = page2;
  page = page2;
  if (!(await windowsHidden(app)).hidden) throw new Error('a janela do app ficou visível');
  if (fs.existsSync(ctx.paths.passwordsFile) && fs.readFileSync(ctx.paths.passwordsFile, 'utf-8').includes(cfg.hostAlias)) {
    problems.push('a senha ficou lembrada (passwords.json)');
  }
  const chip = await waitUntil(() => chipState(page, cfg.hostAlias), { timeout: 30_000, what: 'chip do servidor na barra' });
  await sleep(2000); // a conexão automática pula o servidor que pede senha: o estado não muda
  const settled = await chipState(page, cfg.hostAlias);
  if (settled !== 'needs_password') throw new Error(`chip "${settled ?? chip}" ao reabrir (esperado "precisa de senha")`);
  ctx.out.info(6, 'reaberto; o chip pede a senha de novo');
  await press(page.locator(`${T('host-chip')}[data-host="${cfg.hostAlias}"]`), 'chip do servidor');
  await submitPassword(page, ctx.password);
  const s = await waitConnected(ctx, { viaModal: false });
  ctx.out.info(6, `conectado de novo em ${s} s`);

  try {
    const away = await waitUntil(() => findAwayFinished(pumpLog(ctx), from), {
      timeout: TIMEOUTS.awayLine, interval: 500, what: 'linha AWAY com terminou/terminaram',
    });
    const banner = await page.locator(T('away-text')).textContent({ timeout: 5000 }).catch(() => null);
    if (!banner || !/terminou|terminaram/.test(banner)) problems.push('a faixa do resumo não aparece no escritório');
    ctx.out.info(6, `resumo: ${away}`);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }

  await openChat(page, ctx.agents.A, 60_000);
  const items = await waitTurnEnd(ctx, MESSAGES.count300);
  const n = longestCountFromOne(answerText(items));
  if (n < 300) problems.push(`a resposta conta só de 1 a ${n} (esperado 1 a 300)`);
  else ctx.out.info(6, `histórico: resposta com 1 a ${n} em ordem`);
  if (problems.length > 0) throw new Error(problems.join('; '));
}

export async function step7(ctx) {
  need(ctx.connected && ctx.rooms.orbit, 'sala orbit ausente ou servidor desconectado');
  const { page, cfg } = ctx;
  if (cfg.step7Gate) {
    ctx.out.info(7, `aguardando o arquivo ${cfg.step7Gate} (crie antes a referência no servidor)`);
    ctx.out.cmd('referência no servidor', REMOTE.createReference);
    await waitUntil(() => fs.existsSync(cfg.step7Gate), { timeout: TIMEOUTS.gate, interval: 1000, what: 'arquivo do portão do passo 7' });
  } else {
    ctx.out.info(7, `referência no servidor já criada pelo controlador: ${REMOTE.reference}`);
  }
  await closeChat(page);
  const known = new Set((await officeCards(page)).map((c) => c.key).filter(Boolean));
  await openRoomsPanel(page);
  await press(roomButton(page, ROOMS.orbit.name, 'room-conversations'), 'Conversas antigas');
  // O primeiro desenho do modal ainda não começou a carregar (vazio e sem "carregando"): só vale a lista depois de
  // um carregamento visto, ou já com conversas.
  let sawLoading = false;
  const sessions = await waitUntil(async () => {
    const state = await page.evaluate(() => {
      const modal = document.querySelector('[data-testid="conversations-modal"]');
      if (!modal) return null;
      return {
        loading: modal.getAttribute('data-loading') === 'true',
        error: modal.querySelector('[data-testid="conversations-error"]')?.textContent ?? null,
        sessions: [...modal.querySelectorAll('[data-testid="session-item"]')].map((el) => ({
          sessionId: el.getAttribute('data-session-id'),
          lastModified: Number(el.getAttribute('data-last-modified')),
          fileSize: el.getAttribute('data-file-size') === '' ? null : Number(el.getAttribute('data-file-size')),
        })),
      };
    });
    if (!state) return null;
    if (state.error) throw abort(`conversas antigas: ${state.error}`);
    if (state.loading) {
      sawLoading = true;
      return null;
    }
    if (state.sessions.length > 0) return state.sessions;
    if (sawLoading) throw abort('nenhuma conversa antiga na sala orbit');
    return null;
  }, { timeout: 60_000, interval: 100, what: 'lista de conversas antigas' });
  const pick = pickConversation(sessions);
  if (!pick) throw new Error('nenhuma conversa antiga na sala orbit');
  const ageMin = Math.max(0, Math.round((Date.now() - pick.session.lastModified) / 60_000));
  ctx.out.info(7, `primeira página: ${sessions.length} conversas; escolhida (${pick.rule}): há ${ageMin} min, ${sizeLabel(pick.session.fileSize)}`);

  await press(page.locator(`${T('session-item')}[data-session-id="${pick.session.sessionId}"]`), 'conversa escolhida');
  const fork = page.locator(T('session-fork'));
  await fork.waitFor({ state: 'attached', timeout: 10_000 });
  const suggested = (await fork.getAttribute('data-default')) === 'true' ? 'Abrir uma cópia' : 'Continuar a conversa';
  ctx.out.info(7, `padrão sugerido: ${suggested}; escolhendo "Abrir uma cópia"`);
  await press(fork, 'Abrir uma cópia'); // uma vez só: a importação nunca é repetida

  let stillImporting = false;
  const key = await waitUntil(async () => {
    const error = await page.locator(T('conversations-error')).textContent({ timeout: 200 }).catch(() => null);
    if (error) {
      if (!/Ainda importando/.test(error)) throw abort(`importação: ${error}`);
      if (!stillImporting) ctx.out.info(7, 'o app avisa que ainda está importando; esperando (sem repetir)');
      stillImporting = true;
    }
    const fresh = (await officeCards(page)).filter((c) => c.key && !known.has(c.key));
    const drawer = await drawerState(page);
    return fresh.find((c) => c.key === drawer?.key)?.key ?? null;
  }, { timeout: TIMEOUTS.importAnswer + TIMEOUTS.importGrace, interval: 1000, what: 'agente da conversa importada' });
  ctx.agents.imported = key;
  ctx.created.add(key);
  if (await page.locator(T('conversations-modal')).count()) await closeTopModal(page);
  ctx.out.info(7, `agente importado: ${key}`);

  try {
    await confirmSetting(ctx, 'chat-mode', 'mode', 'plan', 'modo Plano');
    await sendMessage(page, MESSAGES.lastTopic);
    const items = await waitTurnEnd(ctx, MESSAGES.lastTopic, { timeout: TIMEOUTS.turn + TIMEOUTS.importAnswer });
    const answer = answerText(items).trim();
    if (answer === '') throw new Error('sem resposta de texto');
    if (items.some((i) => i.kind === 'request-card')) throw new Error('um cartão de pedido apareceu');
    ctx.out.info(7, `resposta com ${answer.length} caracteres; nenhum cartão de permissão`);
  } catch (error) {
    await settleOpenAgent(ctx);
    throw error;
  } finally {
    ctx.out.cmd('arquivos de /root/orbit-gabriel mais novos que a referência (deve vir vazio)', REMOTE.findNewer);
  }
}

export async function step8(ctx) {
  need(ctx.connected && ctx.agents.A, 'agente A ausente ou servidor desconectado');
  const { page, cfg } = ctx;
  await openChat(page, ctx.agents.A);
  await watchChip(page, cfg.hostAlias);
  try {
    await sendMessage(page, MESSAGES.count200);
    await waitStreaming(ctx, MESSAGES.count200);
    const kill = await killAppTunnel(ctx.paths.knownHosts, helperEnv(process.env));
    if (!kill.ok) throw new Error(`túnel não encerrado: ${kill.reason} (ssh.exe: ${kill.total}); nada foi encerrado`);
    ctx.out.info(8, `túnel do app encerrado (ssh.exe no Windows: ${kill.total}, 1 do app)`);
    const log = await waitUntil(async () => {
      const l = await readChipLog(page);
      if (l.passwordSeen) throw abort('um diálogo de senha apareceu na reconexão');
      const at = l.states.indexOf('reconnecting');
      return at !== -1 && l.states[l.states.length - 1] === 'connected' && l.states.lastIndexOf('connected') > at ? l : null;
    }, { timeout: TIMEOUTS.reconnect, interval: 250, what: 'reconectando… → conectado' });
    const after = log.states.slice(log.states.indexOf('reconnecting'));
    if (after.some((s) => STUCK_STATES.has(s))) throw new Error(`estado inesperado na reconexão: ${after.join(' → ')}`);
    ctx.out.info(8, `chip: ${log.states.join(' → ')}`);
    const items = await waitTurnEnd(ctx, MESSAGES.count200);
    const n = longestCountFromOne(answerText(items));
    if (n < 200) throw new Error(`a resposta conta só de 1 a ${n} (esperado 1 a 200 sem buracos)`);
    if ((await readChipLog(page)).passwordSeen) throw new Error('um diálogo de senha apareceu');
    ctx.out.info(8, `resposta completa: 1 a ${n}`);
  } catch (error) {
    await settleOpenAgent(ctx);
    throw error;
  } finally {
    await stopChipWatch(page);
  }
}

/** Passo 9: roda sempre (também depois de uma falha). Devolve os problemas encontrados. */
export async function step9(ctx) {
  const problems = [];
  const leftOpen = [];
  if (ctx.created.size > 0) {
    if (ctx.page && ctx.connected) {
      await closeChat(ctx.page).catch(() => {});
      for (const key of ctx.created) {
        try {
          const id = await cardIdOf(ctx.page, key);
          if (id === null) continue; // já saiu do escritório
          await press(ctx.page.locator(`div[title="Agent ${id}"] button[title="Close agent"]`).first(), `fechar ${key}`);
          await waitUntil(async () => (await cardIdOf(ctx.page, key)) === null, {
            timeout: TIMEOUTS.closeAgent, what: `agente ${key} fechado`,
          });
        } catch {
          leftOpen.push(key);
        }
      }
    } else {
      leftOpen.push(...ctx.created);
    }
  }
  ctx.out.info(9, `agentes criados: ${ctx.created.size}; fechados: ${ctx.created.size - leftOpen.length}`);
  for (const key of leftOpen) {
    ctx.out.cmd(`fechar o agente que ficou aberto (${key})`, `node tools/service-cli.mjs close ${key.split('/').slice(1).join('/')}`);
  }
  if (leftOpen.length > 0) problems.push(`${leftOpen.length} agente(s) não fechado(s)`);
  if (ctx.app) {
    const quit = await quitApp(ctx.app);
    ctx.app = null;
    ctx.page = null;
    if (!quit.graceful) problems.push('o app não saiu pelo caminho normal (encerrado à força)');
    else ctx.out.info(9, 'app fechado');
  }
  return problems;
}

export const SCENARIO = [step1, step2, step3, step4, step5, step6, step7, step8];
