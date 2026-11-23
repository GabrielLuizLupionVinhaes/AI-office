// Ajudantes de página do roteiro: tudo pelos `data-testid` dos componentes do escritório (src/escritorio) e por
// atributos estáveis do vendor (o cartão do agente tem `title="Agent <id>"`). Os cliques são `HTMLElement.click()`
// no próprio elemento: o React recebe o evento e um botão de envio envia o formulário, sem depender de a janela
// estar na tela.

export const T = (id) => `[data-testid="${id}"]`;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Um erro que encerra a espera na hora (ex.: senha recusada), em vez de ser tentado de novo. */
export function abort(message) {
  const error = new Error(message);
  error.abort = true;
  return error;
}

/**
 * Repete `fn` até ela devolver algo verdadeiro; senão erro `tempo esgotado: <what>`. Um erro de `abort()` sai na
 * hora; os outros contam como "ainda não".
 */
export async function waitUntil(fn, { timeout, interval = 250, what }) {
  const end = Date.now() + timeout;
  let lastError = null;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
      lastError = null;
    } catch (error) {
      if (error && error.abort === true) throw error;
      lastError = error;
    }
    if (Date.now() >= end) {
      const detail = lastError instanceof Error ? ` (${lastError.message.split('\n')[0]})` : '';
      throw new Error(`tempo esgotado: ${what}${detail}`);
    }
    await sleep(interval);
  }
}

/** Clica no elemento (um só; habilitado). */
export async function press(locator, what, timeout = 15_000) {
  try {
    await locator.waitFor({ state: 'attached', timeout });
  } catch {
    throw new Error(`não encontrado: ${what}`);
  }
  const disabled = await locator.evaluate((el) => el.disabled === true);
  if (disabled) throw new Error(`desabilitado: ${what}`);
  await locator.evaluate((el) => el.click());
}

/**
 * Escreve num campo controlado pelo React (setter nativo + evento `input`) e confere o valor sem devolvê-lo. Serve
 * também para a senha: o valor nunca volta para o Node nem aparece numa mensagem de erro.
 */
export async function setValue(locator, value, what) {
  try {
    await locator.waitFor({ state: 'attached', timeout: 15_000 });
  } catch {
    throw new Error(`não encontrado: ${what}`);
  }
  const ok = await locator.evaluate((el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (!setter) return false;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value === v;
  }, value);
  if (!ok) throw new Error(`não foi possível preencher: ${what}`);
}

/** Escolhe a opção de um <select> controlado pelo React (o valor mostrado depois é o do estado do app). */
export async function chooseOption(locator, value, what) {
  try {
    await locator.waitFor({ state: 'attached', timeout: 15_000 });
  } catch {
    throw new Error(`não encontrado: ${what}`);
  }
  const ok = await locator.evaluate((el, v) => {
    if (el.disabled) return 'desabilitado';
    if (![...el.options].some((o) => o.value === v && !o.disabled)) return 'opção ausente';
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(el, v);
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  }, value);
  if (ok !== 'ok') throw new Error(`${what}: ${ok}`);
}

/** As opções de um <select>: `{ value, label, disabled }`. */
export function selectOptions(locator) {
  return locator.evaluate((el) => [...el.options].map((o) => ({ value: o.value, label: o.textContent ?? '', disabled: o.disabled })));
}

/** Fecha o modal de cima (Escape, como o usuário). */
export async function closeTopModal(page) {
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
}

// ── Barra de servidores ───────────────────────────────────────────────

/** O estado do chip do servidor (`data-state`), ou null se ele não aparece na barra. */
export function chipState(page, alias) {
  return page.evaluate(
    (a) => document.querySelector(`[data-testid="host-chip"][data-host="${CSS.escape(a)}"]`)?.getAttribute('data-state') ?? null,
    alias,
  );
}

export function passwordDialogOpen(page) {
  return page.evaluate(() => !!document.querySelector('[data-testid="password-input"]'));
}

/**
 * Digita a senha no diálogo aberto e conecta, com `Lembrar` desmarcado. Nenhuma mensagem de erro daqui leva a
 * senha: os erros são reescritos.
 */
export async function submitPassword(page, password) {
  const input = page.locator(T('password-input'));
  const remember = page.locator(T('password-remember'));
  try {
    await input.waitFor({ state: 'attached', timeout: 15_000 });
    if (await remember.evaluate((el) => el.checked)) await remember.evaluate((el) => el.click());
    if (await remember.evaluate((el) => el.checked)) throw new Error('Lembrar continua marcado');
    await setValue(input, password, 'campo de senha');
    await press(page.locator(T('password-submit')), 'Conectar');
  } catch (error) {
    const reason = error instanceof Error && /Lembrar|não encontrado|desabilitado/.test(error.message)
      ? error.message.split('\n')[0]
      : 'falha ao digitar a senha';
    throw new Error(reason);
  }
}

/**
 * Observa, na página, as mudanças do chip do servidor e se um diálogo de senha aparece (MutationObserver: não perde
 * um `reconectando…` curto). `readChipLog` devolve o que foi visto.
 */
export async function watchChip(page, alias) {
  await page.evaluate((a) => {
    const w = window;
    w.__aceiteChip?.observer.disconnect();
    const states = [];
    const read = () => document.querySelector(`[data-testid="host-chip"][data-host="${CSS.escape(a)}"]`)?.getAttribute('data-state') ?? null;
    const state = { states, passwordSeen: false, observer: null };
    const note = () => {
      const s = read();
      if (s !== null && states[states.length - 1] !== s) states.push(s);
      if (document.querySelector('[data-testid="password-input"]')) state.passwordSeen = true;
    };
    note();
    state.observer = new MutationObserver(note);
    state.observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] });
    w.__aceiteChip = state;
  }, alias);
}

export function readChipLog(page) {
  return page.evaluate(() => {
    const s = window.__aceiteChip;
    return s ? { states: [...s.states], passwordSeen: s.passwordSeen } : { states: [], passwordSeen: false };
  });
}

export async function stopChipWatch(page) {
  await page.evaluate(() => {
    window.__aceiteChip?.observer.disconnect();
    delete window.__aceiteChip;
  }).catch(() => {});
}

// ── Salas ─────────────────────────────────────────────────────────────

/** Abre o modal "Nova sala" pelo + do escritório ("+ Directory"). */
export async function openRoomModal(page) {
  await press(page.locator('button[aria-label="New agent"][title="Launch agent"]'), 'botão + do escritório');
  await press(page.locator('[data-testid="launch-drawer"] button', { hasText: '+ Directory' }), '+ Directory');
  await page.locator(T('room-modal')).waitFor({ state: 'attached', timeout: 15_000 });
}

/**
 * Leitores da página: funções sem referências de fora, rodadas na página pelo `page.evaluate` e, nos testes do
 * webview, sobre os componentes de verdade (happy-dom). Só leem o DOM.
 */
export function readRoomModal() {
  const modal = document.querySelector('[data-testid="room-modal"]');
  if (!modal) return null;
  const select = modal.querySelector('[data-testid="room-host"]');
  return {
    step: modal.getAttribute('data-step'),
    hosts: select ? [...select.options].map((o) => o.value).filter((v) => v !== '') : [],
    path: modal.querySelector('[data-testid="room-path"]')?.textContent ?? '',
    error: modal.querySelector('[data-testid="room-error"]')?.textContent ?? null,
  };
}

export function roomModalState(page) {
  return page.evaluate(readRoomModal);
}

/** Abre o painel Salas e devolve as linhas `{ roomId, name, host, path }`. */
export async function openRoomsPanel(page) {
  await press(page.locator(T('rooms-open')), 'botão Salas');
  await page.locator(T('rooms-panel')).waitFor({ state: 'attached', timeout: 15_000 });
  return roomRows(page);
}

export function roomRows(page) {
  return page.evaluate(() => [...document.querySelectorAll('[data-testid="room-row"]')].map((li) => ({
    roomId: li.getAttribute('data-room-id'),
    name: li.getAttribute('data-room-name'),
    host: li.getAttribute('data-host'),
    text: li.textContent ?? '',
  })));
}

export function roomButton(page, roomName, testId) {
  return page.locator(`${T('room-row')}[data-room-name="${roomName}"] ${T(testId)}`);
}

// ── Agentes no escritório ─────────────────────────────────────────────

/** Os cartões de agente do escritório, com a chave de cada um (`servidor/agentId`, pelo app). */
export function officeCards(page) {
  return page.evaluate(async () => {
    const ids = [...document.querySelectorAll('div[title^="Agent "]')]
      .map((el) => Number((el.getAttribute('title') ?? '').slice('Agent '.length)))
      .filter((id) => Number.isInteger(id));
    const out = [];
    for (const id of ids) {
      const key = await window.escritorio.chat.keyOf(id);
      out.push({ id, key: key ? `${key.hostAlias}/${key.agentId}` : null });
    }
    return out;
  });
}

export async function cardIdOf(page, keyStr) {
  const card = (await officeCards(page)).find((c) => c.key === keyStr);
  return card ? card.id : null;
}

// ── Chat ──────────────────────────────────────────────────────────────

/** A gaveta de chat aberta (leitor da página): chave, título, estado, seletores; null se fechada. */
export function readDrawer() {
  const d = document.querySelector('[data-testid="chat-drawer"]');
  if (!d) return null;
  const badge = d.querySelector('[data-testid="chat-state"]');
  const model = d.querySelector('[data-testid="chat-model"]');
  const mode = d.querySelector('[data-testid="chat-mode"]');
  return {
    key: d.getAttribute('data-agent-key') || null,
    open: d.getAttribute('data-open') === 'true',
    title: d.querySelector('[data-testid="chat-title"]')?.textContent ?? '',
    state: badge?.getAttribute('data-state') ?? null,
    offline: badge?.getAttribute('data-offline') === 'true',
    model: model ? model.value : null,
    modelLabel: model ? (model.selectedOptions[0]?.textContent ?? '') : '',
    modelDisabled: model ? model.disabled : true,
    mode: mode ? mode.value : null,
    modeDisabled: mode ? mode.disabled : true,
    error: d.querySelector('[data-testid="chat-error"]')?.textContent ?? null,
    inputDisabled: d.querySelector('[data-testid="chat-input"]')?.disabled ?? true,
  };
}

export function drawerState(page) {
  return page.evaluate(readDrawer);
}

/** Abre o chat do agente pelo cartão dele no escritório. */
export async function openChat(page, keyStr, timeout = 30_000) {
  const id = await waitUntil(() => cardIdOf(page, keyStr), { timeout, what: `cartão do agente ${keyStr}` });
  await press(page.locator(`div[title="Agent ${id}"]`).first(), `cartão do agente ${keyStr}`);
  await waitUntil(async () => (await drawerState(page))?.key === keyStr, { timeout, what: `chat do agente ${keyStr}` });
}

export async function closeChat(page) {
  if ((await drawerState(page)) === null) return;
  await press(page.locator(T('chat-close')), 'fechar o chat');
  await waitUntil(async () => (await drawerState(page)) === null, { timeout: 15_000, what: 'gaveta fechada' });
}

/** Os itens do chat aberto, na ordem (leitor da página). */
export function readChatItems() {
  const list = document.querySelector('[data-testid="chat-messages"]');
  if (!list) return [];
  const kinds = ['chat-user', 'chat-assistant', 'tool-card', 'request-card', 'chat-turn', 'chat-notice'];
  return [...list.querySelectorAll(kinds.map((k) => `[data-testid="${k}"]`).join(','))].map((el) => {
    const kind = el.getAttribute('data-testid');
    const attr = (name) => el.getAttribute(name);
    let text = el.textContent ?? '';
    if (kind === 'chat-user') text = el.firstElementChild?.textContent ?? text;
    if (kind === 'chat-assistant') text = el.querySelector('[data-testid="assistant-text"]')?.textContent ?? '';
    return {
      kind,
      text,
      streaming: attr('data-streaming') === 'true',
      queued: attr('data-queued') === 'true',
      tool: attr('data-tool'),
      done: attr('data-done') === 'true',
      error: attr('data-error') === 'true',
      requestKind: attr('data-request-kind'),
      requestId: attr('data-request-id'),
      outcome: attr('data-outcome') ?? '',
      hasDiff: !!el.querySelector('[data-testid="diff-view"]'),
    };
  });
}

export function chatItems(page) {
  return page.evaluate(readChatItems);
}

/** Envia pela caixa do chat aberto (texto + Enviar). */
export async function sendMessage(page, text) {
  await waitUntil(async () => {
    const d = await drawerState(page);
    return d && !d.inputDisabled;
  }, { timeout: 60_000, what: 'caixa de mensagem habilitada' });
  await setValue(page.locator(T('chat-input')), text, 'caixa de mensagem');
  await waitUntil(() => page.locator(T('chat-send')).evaluate((el) => !el.disabled), { timeout: 10_000, what: 'Enviar habilitado' });
  await press(page.locator(T('chat-send')), 'Enviar');
}

/** O botão de um pedido do chat aberto (pelo `requestId`). */
export function requestButton(page, requestId, testId) {
  return page.locator(`${T('request-card')}[data-request-id="${requestId}"] ${T(testId)}`);
}
