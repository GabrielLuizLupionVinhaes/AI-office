// escritorio-ia: arquivo novo. Redutor puro do chat: envelopes de eventos do agente (protocolo) → itens desenhados
// pela gaveta. O histórico chega em páginas (as mais antigas por último) e os eventos ao vivo, um a um; a
// deduplicação é pelo `seq`.
import type {
  AgentEvent,
  AgentState,
  AgentSummary,
  EffortLevel,
  EventEnvelope,
  PendingRequest,
  PermissionModeId,
} from '@escritorio-ia/protocol';

export type RequestOutcome = 'allowed' | 'denied' | 'answered' | 'cancelled';
export interface ToolResult {
  isError: boolean;
  content: string;
}

export type ChatItem =
  | { kind: 'user'; seq: number; text: string; source: 'app' | 'history'; queued: boolean }
  | {
      kind: 'assistant';
      seq: number;
      messageId: string;
      model: string | null;
      text: string;
      thinking: string;
      streaming: boolean;
      toolUseIds: string[];
    }
  | { kind: 'tool'; seq: number; toolUseId: string; name: string; input: unknown; result: ToolResult | null }
  | { kind: 'request'; seq: number; request: PendingRequest; outcome: RequestOutcome | null }
  | { kind: 'turn'; seq: number; subtype: string; isError: boolean; durationMs: number; costUsd: number | null }
  | { kind: 'notice'; seq: number; level: 'info' | 'warn' | 'error'; message: string };

/**
 * Interno do redutor (não é para desenhar): os envelopes já aplicados (trechos de resposta só do turno em
 * andamento, compactados no fim de cada turno) e o último resumo. Com eles, uma página antiga do histórico refaz
 * os itens na ordem do `seq`: um resultado de ferramenta ou o desfecho de um pedido que chegou antes do item (que
 * estava na página ainda não carregada) fica ligado a ele.
 */
export interface ChatLog {
  envelopes: EventEnvelope[];
  summary: AgentSummary | null;
}

export interface ChatState {
  items: ChatItem[];
  /** O menor `seq` aplicado (a próxima página antiga é a de antes dele); null sem nenhum evento. */
  firstSeq: number | null;
  /** O maior `seq` aplicado; eventos ao vivo até ele são repetidos. */
  lastSeq: number;
  state: AgentState;
  model: string | null;
  mode: PermissionModeId | null;
  /** O esforço escolhido; null é o padrão do modelo (e o de um serviço sem esforço). */
  effort: EffortLevel | null;
  usedTokens: number | null;
  /** Ainda pode haver histórico antes de `firstSeq` (verdadeiro até a primeira página dizer que não). */
  hasMoreHistory: boolean;
  log?: ChatLog;
}

export type ChatAction =
  /** Uma página do histórico (as antigas vão para o começo). */
  | { type: 'history'; events: EventEnvelope[]; hasMore: boolean }
  | { type: 'live'; envelope: EventEnvelope }
  | { type: 'summary'; summary: AgentSummary };

export const initialChatState: ChatState = {
  items: [],
  firstSeq: null,
  lastSeq: 0,
  state: 'idle',
  model: null,
  mode: null,
  effort: null,
  usedTokens: null,
  hasMoreHistory: true,
};

const EMPTY_LOG: ChatLog = { envelopes: [], summary: null };

type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>;
type AssistantMessage = Extract<AgentEvent, { type: 'assistant_message' }>;

/** O que um evento muda: itens (cópia do array; os itens em si nunca são alterados) e cabeçalho. */
interface Work {
  items: ChatItem[];
  state: AgentState;
  model: string | null;
  mode: PermissionModeId | null;
  effort: EffortLevel | null;
  usedTokens: number | null;
}

function workFrom(s: ChatState): Work {
  return {
    items: s.items.slice(), state: s.state, model: s.model, mode: s.mode, effort: s.effort, usedTokens: s.usedTokens,
  };
}

function lastIndex(items: ChatItem[], match: (item: ChatItem) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) if (match(items[i]!)) return i;
  return -1;
}

const isStreaming = (item: ChatItem): item is AssistantItem => item.kind === 'assistant' && item.streaming;

/** Junta dois trechos de texto de uma mesma resposta (parágrafos separados). */
const joinText = (a: string, b: string) => (a === '' ? b : b === '' ? a : `${a}\n\n${b}`);

function blocksText(blocks: AssistantMessage['blocks'], type: 'text' | 'thinking'): string {
  return blocks
    .filter((b) => b.type === type)
    .map((b) => (b as { text: string }).text)
    .reduce(joinText, '');
}

function applyDelta(w: Work, seq: number, messageId: string, text: string): void {
  // Sem id, o trecho é da resposta em andamento; com id, só da bolha em andamento com o mesmo id (uma bolha já
  // finalizada com esse id recebe o texto quando a próxima `assistant_message` dele chegar).
  const i =
    messageId === ''
      ? lastIndex(w.items, isStreaming)
      : lastIndex(w.items, (it) => isStreaming(it) && it.messageId === messageId);
  if (i >= 0) {
    const item = w.items[i] as AssistantItem;
    w.items[i] = { ...item, text: item.text + text };
    return;
  }
  w.items.push({
    kind: 'assistant',
    seq,
    messageId,
    model: null,
    text,
    thinking: '',
    streaming: true,
    toolUseIds: [],
  });
}

/**
 * A resposta final substitui o texto dos trechos. O SDK pode mandar uma mensagem por bloco com o mesmo id
 * (raciocínio, texto, ferramenta): elas se somam na mesma bolha.
 */
function applyAssistant(w: Work, seq: number, ev: AssistantMessage): void {
  const text = blocksText(ev.blocks, 'text');
  const thinking = blocksText(ev.blocks, 'thinking');
  const toolUses = ev.blocks.filter(
    (b): b is Extract<AssistantMessage['blocks'][number], { type: 'tool_use' }> => b.type === 'tool_use',
  );
  const ids = toolUses.map((b) => b.id);

  let streamIdx = lastIndex(w.items, (it) => isStreaming(it) && it.messageId === ev.messageId);
  if (streamIdx < 0) streamIdx = lastIndex(w.items, (it) => isStreaming(it) && it.messageId === '');
  const doneIdx =
    ev.messageId === ''
      ? -1
      : w.items.findIndex((it) => it.kind === 'assistant' && !it.streaming && it.messageId === ev.messageId);

  if (doneIdx >= 0) {
    const done = w.items[doneIdx] as AssistantItem;
    w.items[doneIdx] = {
      ...done,
      model: ev.model,
      text: joinText(done.text, text),
      thinking: joinText(done.thinking, thinking),
      toolUseIds: [...done.toolUseIds, ...ids.filter((id) => !done.toolUseIds.includes(id))],
    };
    // Os trechos em andamento eram deste bloco: o texto final já os substitui.
    if (streamIdx >= 0) w.items.splice(streamIdx, 1);
  } else if (streamIdx >= 0) {
    const item = w.items[streamIdx] as AssistantItem;
    w.items[streamIdx] = {
      ...item,
      messageId: ev.messageId,
      model: ev.model,
      text,
      thinking,
      streaming: false,
      toolUseIds: ids,
    };
  } else {
    w.items.push({
      kind: 'assistant',
      seq,
      messageId: ev.messageId,
      model: ev.model,
      text,
      thinking,
      streaming: false,
      toolUseIds: ids,
    });
  }

  for (const b of toolUses) {
    if (w.items.some((it) => it.kind === 'tool' && it.toolUseId === b.id)) continue;
    w.items.push({ kind: 'tool', seq, toolUseId: b.id, name: b.name, input: b.input, result: null });
  }
}

/** Fecha a resposta em andamento e tira as mensagens da fila (fim de turno ou de atividade). */
function closeActivity(w: Work): void {
  for (let i = 0; i < w.items.length; i++) {
    const it = w.items[i]!;
    if (it.kind === 'assistant' && it.streaming) w.items[i] = { ...it, streaming: false };
    else if (it.kind === 'user' && it.queued) w.items[i] = { ...it, queued: false };
  }
}

/** Aplica um evento. Eventos de cabeçalho com `seq` até `headerFloor` são mais antigos que o resumo: não valem. */
function applyEvent(w: Work, envelope: EventEnvelope, headerFloor: number): void {
  const { seq, event: ev } = envelope;
  switch (ev.type) {
    case 'state':
      // Parado sem `turn_end` (o CLI caiu, o serviço reiniciou): a resposta acabou ali, valha ou não o cabeçalho.
      if (ev.state !== 'working' && ev.state !== 'waiting') closeActivity(w);
      if (seq > headerFloor) w.state = ev.state;
      return;
    case 'settings':
      if (seq > headerFloor) {
        w.model = ev.model;
        w.mode = ev.permissionMode;
        w.effort = ev.effort ?? null;
      }
      return;
    case 'context':
      if (seq > headerFloor) w.usedTokens = ev.usedTokens;
      return;
    case 'session':
      return;
    case 'user_message':
      w.items.push({
        kind: 'user',
        seq,
        text: ev.text,
        source: ev.source,
        queued: w.state === 'working' || w.state === 'waiting',
      });
      return;
    case 'assistant_delta':
      applyDelta(w, seq, ev.messageId, ev.text);
      return;
    case 'assistant_message':
      applyAssistant(w, seq, ev);
      return;
    case 'tool_result': {
      // Sem o item (resultado de um subagente), o evento é ignorado.
      const i = lastIndex(w.items, (it) => it.kind === 'tool' && it.toolUseId === ev.toolUseId);
      if (i >= 0) {
        w.items[i] = {
          ...(w.items[i] as Extract<ChatItem, { kind: 'tool' }>),
          result: { isError: ev.isError, content: ev.content },
        };
      }
      return;
    }
    case 'request': {
      // O mesmo pedido pode já estar na lista (veio do resumo): atualiza no lugar.
      const i = lastIndex(w.items, (it) => it.kind === 'request' && it.request.requestId === ev.request.requestId);
      if (i >= 0) {
        w.items[i] = { ...(w.items[i] as Extract<ChatItem, { kind: 'request' }>), seq, request: ev.request };
      } else {
        w.items.push({ kind: 'request', seq, request: ev.request, outcome: null });
      }
      return;
    }
    case 'request_resolved': {
      const i = lastIndex(w.items, (it) => it.kind === 'request' && it.request.requestId === ev.requestId);
      if (i >= 0) w.items[i] = { ...(w.items[i] as Extract<ChatItem, { kind: 'request' }>), outcome: ev.outcome };
      return;
    }
    case 'turn_end':
      closeActivity(w);
      w.items.push({
        kind: 'turn',
        seq,
        subtype: ev.subtype,
        isError: ev.isError,
        durationMs: ev.durationMs,
        costUsd: ev.costUsd,
      });
      return;
    case 'notice':
      w.items.push({ kind: 'notice', seq, level: ev.level, message: ev.message });
      return;
  }
}

/** O resumo é o agente "agora" (até `lastSeq`): cabeçalho e os pedidos ainda sem cartão. */
function applySummary(w: Work, s: AgentSummary): void {
  w.state = s.state;
  w.model = s.model;
  w.mode = s.permissionMode;
  w.effort = s.effort ?? null;
  for (const request of s.pending) {
    if (w.items.some((it) => it.kind === 'request' && it.request.requestId === request.requestId)) continue;
    w.items.push({ kind: 'request', seq: s.lastSeq, request, outcome: null });
  }
}

/** Refaz itens e cabeçalho do zero, na ordem do `seq`, com o resumo no ponto em que ele foi tirado. */
function rebuild(envelopes: EventEnvelope[], summary: AgentSummary | null): Work {
  const w: Work = { items: [], state: initialChatState.state, model: null, mode: null, effort: null, usedTokens: null };
  let pendingSummary = summary;
  for (const envelope of envelopes) {
    if (pendingSummary && envelope.seq > pendingSummary.lastSeq) {
      applySummary(w, pendingSummary);
      pendingSummary = null;
    }
    applyEvent(w, envelope, 0);
  }
  if (pendingSummary) applySummary(w, pendingSummary);
  return w;
}

/** No fim de um turno, os trechos seguidos de uma mesma resposta viram um só (refazer dá o mesmo texto). */
function compactDeltas(envelopes: EventEnvelope[]): EventEnvelope[] {
  const out: EventEnvelope[] = [];
  for (const e of envelopes) {
    const prev = out[out.length - 1];
    if (
      e.event.type === 'assistant_delta' &&
      prev?.event.type === 'assistant_delta' &&
      prev.event.messageId === e.event.messageId
    ) {
      out[out.length - 1] = { ...prev, event: { ...prev.event, text: prev.event.text + e.event.text } };
    } else {
      out.push(e);
    }
  }
  return out;
}

function withWork(s: ChatState, w: Work): ChatState {
  return {
    ...s, items: w.items, state: w.state, model: w.model, mode: w.mode, effort: w.effort, usedTokens: w.usedTokens,
  };
}

function applyLive(s: ChatState, envelope: EventEnvelope): ChatState {
  if (envelope.seq <= s.lastSeq) return s;
  const log = s.log ?? EMPTY_LOG;
  const w = workFrom(s);
  applyEvent(w, envelope, log.summary?.lastSeq ?? 0);
  let envelopes = [...log.envelopes, envelope];
  if (envelope.event.type === 'turn_end') envelopes = compactDeltas(envelopes);
  return {
    ...withWork(s, w),
    firstSeq: s.firstSeq ?? envelope.seq,
    lastSeq: envelope.seq,
    log: { envelopes, summary: log.summary },
  };
}

function applyHistory(s: ChatState, events: EventEnvelope[], hasMore: boolean): ChatState {
  // Já presentes: dentro do intervalo aplicado. O histórico do serviço não traz trechos de resposta.
  const known = (seq: number) => s.firstSeq !== null && seq >= s.firstSeq && seq <= s.lastSeq;
  const fresh = new Map<number, EventEnvelope>();
  for (const e of events) {
    if (e.event.type !== 'assistant_delta' && !known(e.seq) && !fresh.has(e.seq)) fresh.set(e.seq, e);
  }
  if (fresh.size === 0) return s.hasMoreHistory === hasMore ? s : { ...s, hasMoreHistory: hasMore };

  const log = s.log ?? EMPTY_LOG;
  const envelopes = [...log.envelopes, ...fresh.values()].sort((a, b) => a.seq - b.seq);
  const seqs = [...fresh.keys()];
  return {
    ...withWork(s, rebuild(envelopes, log.summary)),
    firstSeq: Math.min(s.firstSeq ?? Infinity, ...seqs),
    lastSeq: Math.max(s.lastSeq, ...seqs),
    hasMoreHistory: hasMore,
    log: { envelopes, summary: log.summary },
  };
}

function applySummaryAction(s: ChatState, summary: AgentSummary): ChatState {
  const log = s.log ?? EMPTY_LOG;
  if (log.summary && summary.lastSeq < log.summary.lastSeq) return s; // um resumo mais velho que o atual
  const next: ChatLog = { envelopes: log.envelopes, summary };
  if (summary.lastSeq >= s.lastSeq) {
    const w = workFrom(s);
    applySummary(w, summary);
    return { ...withWork(s, w), log: next };
  }
  // Mais velho que eventos já aplicados: refaz, para os eventos depois dele valerem mais.
  return { ...withWork(s, rebuild(log.envelopes, summary)), log: next };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'history':
      return applyHistory(state, action.events, action.hasMore);
    case 'live':
      return applyLive(state, action.envelope);
    case 'summary':
      return applySummaryAction(state, action.summary);
  }
}
