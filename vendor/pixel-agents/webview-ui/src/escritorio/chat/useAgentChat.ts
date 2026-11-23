// escritorio-ia: arquivo novo. O chat de um agente remoto: histórico (páginas de 200), eventos ao vivo, resumo e
// comandos, tudo por `window.escritorio.chat`.
import type {
  ClientRequest,
  Decision,
  EffortLevel,
  HostInfo,
  PermissionModeId,
  RequestResult,
} from '@escritorio-ia/protocol';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import type { AgentKey, EscritorioApi } from '../api.js';
import { useHosts } from '../useHosts.js';
import { followSummary } from '../chatLogic.js';
import { cleanReason } from '../remoteErrors.js';
import { type ChatAction, chatReducer, type ChatState, initialChatState } from './chatReducer.js';

export const HISTORY_PAGE_SIZE = 200;

const NO_APP = 'O chat só funciona dentro do app.';
const NO_AGENT = 'Nenhum agente aberto.';
const BRIDGE_FAILURE = 'Falha na comunicação com o app.';

export interface AgentChat {
  state: ChatState;
  hostInfo: HostInfo | null;
  /** A última falha ao carregar o histórico (pt-BR); `loadOlder` tenta de novo. */
  loadError: string | null;
  /** A próxima página antiga (ou a primeira, se ela falhou). */
  loadOlder(): Promise<void>;
  /** Os comandos rejeitam com um Error cuja mensagem é a do serviço/app, em pt-BR. */
  send(text: string): Promise<void>;
  interrupt(): Promise<void>;
  setModel(model: string): Promise<void>;
  setMode(mode: PermissionModeId): Promise<void>;
  /** null volta ao padrão do modelo. */
  setEffort(effort: EffortLevel | null): Promise<void>;
  /** O nome da conversa (1 a 60 caracteres). */
  rename(name: string): Promise<void>;
  respond(requestId: string, decision: Decision): Promise<void>;
}

/**
 * O texto de um erro que atravessou o preload. O contextBridge entrega à página só a mensagem do Error (o `code`
 * do serviço se perde); o processo principal manda a mensagem original, em pt-BR. Um prefixo do Electron
 * (`Error invoking remote method '…': Error: `) é removido.
 */
export function chatErrorText(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof (error as { message?: unknown } | null)?.message === 'string'
        ? (error as { message: string }).message
        : typeof error === 'string'
          ? error
          : '';
  const bare = message
    .replace(/^Error invoking remote method '[^']*':\s*/, '')
    .replace(/^(?:[A-Za-z]*Error:\s*)+/, '');
  return bare.trim() === '' ? BRIDGE_FAILURE : cleanReason(bare);
}

// ── host.info: um pedido por servidor ───────────────────────────────

const hostInfoCache = new Map<string, Promise<HostInfo>>();

export const RENAME_NOT_SUPPORTED =
  'Este servidor ainda não sabe renomear: o serviço dele é atualizado na próxima conexão sem agentes trabalhando.';

/** Para os testes (e um servidor atualizado): esquece as informações dos servidores. */
export function clearHostInfoCache(): void {
  hostInfoCache.clear();
}

function hostInfoFor(api: EscritorioApi, key: AgentKey): Promise<HostInfo> {
  let info = hostInfoCache.get(key.hostAlias);
  if (!info) {
    info = api.chat.request<HostInfo>(key, { type: 'host.info' });
    hostInfoCache.set(key.hostAlias, info);
    // Uma falha não fica no cache: a próxima abertura tenta de novo.
    info.catch(() => {
      if (hostInfoCache.get(key.hostAlias) === info) hostInfoCache.delete(key.hostAlias);
    });
  }
  return info;
}

// ── Estado por agente ───────────────────────────────────────────────

const keyIdOf = (key: AgentKey) => `${key.hostAlias}/${key.agentId}`;
const sameKey = (a: AgentKey, b: AgentKey) => a.hostAlias === b.hostAlias && a.agentId === b.agentId;

/** O estado vale só para o agente de que veio: trocar de agente começa do zero, sem mostrar o anterior. */
interface Tagged {
  id: string | null;
  chat: ChatState;
}
type TaggedAction = { id: string; action: ChatAction | { type: 'reset' } };

function taggedReducer(s: Tagged, { id, action }: TaggedAction): Tagged {
  if (action.type === 'reset') return { id, chat: initialChatState };
  const base = s.id === id ? s.chat : initialChatState;
  const chat = chatReducer(base, action);
  return s.id === id && chat === s.chat ? s : { id, chat };
}

/** Uma abertura do chat (ou um resync): respostas de uma sessão anterior são descartadas. */
interface Session {
  key: AgentKey;
  id: string;
  generation: number;
  loading: boolean;
}

export function useAgentChat(key: AgentKey | null): AgentChat {
  const keyId = key ? keyIdOf(key) : null;
  const [tagged, dispatch] = useReducer(taggedReducer, { id: null, chat: initialChatState });
  const state = tagged.id === keyId ? tagged.chat : initialChatState;
  const [info, setInfo] = useState<{ host: string; info: HostInfo } | null>(null);
  const hostInfo = key && info?.host === key.hostAlias ? info.info : null;
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  const loadError = failure && failure.id === keyId ? failure.message : null;
  // A versão do serviço que o servidor deste agente tem agora (conectado); null fora do ar.
  const hosts = useHosts();
  const liveVersion = key ? (hosts.find((h) => h.alias === key.hostAlias)?.status.serviceVersion ?? null) : null;
  const reloadedFor = useRef<string | null>(null);

  const session = useRef<Session | null>(null);
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });

  const loadPage = useCallback(async (sess: Session, beforeSeq: number | null) => {
    const api = window.escritorio;
    if (!api || sess.loading) return;
    sess.loading = true;
    const generation = sess.generation;
    const stale = () => session.current !== sess || sess.generation !== generation;
    try {
      const page = await api.chat.request<RequestResult<'agent.history'>>(sess.key, {
        type: 'agent.history',
        agentId: sess.key.agentId,
        beforeSeq,
        limit: HISTORY_PAGE_SIZE,
      });
      if (stale()) return;
      dispatch({ id: sess.id, action: { type: 'history', events: page.events, hasMore: page.hasMore } });
      setFailure(null);
    } catch (error) {
      if (stale()) return;
      setFailure({ id: sess.id, message: `Não foi possível carregar o histórico: ${chatErrorText(error)}` });
    } finally {
      if (sess.generation === generation) sess.loading = false;
    }
  }, []);

  useEffect(() => {
    const api = window.escritorio;
    if (!api || !key) {
      session.current = null;
      return;
    }
    const sess: Session = { key, id: keyIdOf(key), generation: 0, loading: false };
    session.current = sess;
    dispatch({ id: sess.id, action: { type: 'reset' } });

    const loadHostInfo = () =>
      void hostInfoFor(api, key).then(
        (hi) => {
          if (session.current === sess) setInfo({ host: key.hostAlias, info: hi });
        },
        () => {}, // sem a lista de modelos, os seletores ficam vazios; a próxima abertura tenta de novo
      );
    const followSummaries = () =>
      followSummary(api, key, (summary) => dispatch({ id: sess.id, action: { type: 'summary', summary } }));

    let stopSummary = followSummaries();
    const offLive = api.chat.subscribe(key, (envelope) =>
      dispatch({ id: sess.id, action: { type: 'live', envelope } }),
    );
    // O serviço perdeu a continuidade dos eventos: recomeça do zero (o servidor pode ter sido atualizado).
    const offResync = api.chat.onResync((k) => {
      if (!sameKey(k, key)) return;
      sess.generation++;
      sess.loading = false;
      dispatch({ id: sess.id, action: { type: 'reset' } });
      stopSummary();
      stopSummary = followSummaries();
      hostInfoCache.delete(key.hostAlias);
      loadHostInfo();
      void loadPage(sess, null);
    });
    loadHostInfo();
    void loadPage(sess, null);

    return () => {
      if (session.current === sess) session.current = null;
      offLive();
      offResync();
      stopSummary();
    };
  }, [keyId]); // eslint-disable-line react-hooks/exhaustive-deps

  // O serviço do servidor mudou de versão (ex.: a atualização adiada foi instalada): a lista de modelos e de níveis de
  // esforço é pedida de novo, para este chat e para os próximos (o cache do servidor é trocado). Uma vez por versão
  // vista, para nunca repetir em laço se as duas versões não baterem.
  const cachedVersion = hostInfo?.serviceVersion ?? null;
  useEffect(() => {
    const api = window.escritorio;
    if (!api || !key || liveVersion === null || cachedVersion === null || cachedVersion === liveVersion) return;
    const marker = `${keyIdOf(key)}@${liveVersion}`;
    if (reloadedFor.current === marker) return;
    reloadedFor.current = marker;
    hostInfoCache.delete(key.hostAlias);
    void hostInfoFor(api, key).then(
      (hi) => {
        if (session.current?.id === keyIdOf(key)) setInfo({ host: key.hostAlias, info: hi });
      },
      () => {},
    );
  }, [keyId, liveVersion, cachedVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadOlder = useCallback(async () => {
    const sess = session.current;
    const s = latest.current;
    if (!sess || !s.hasMoreHistory) return;
    await loadPage(sess, s.firstSeq);
  }, [loadPage]);

  const command = useCallback(async (build: (agentId: string) => ClientRequest): Promise<void> => {
    const api = window.escritorio;
    if (!api) throw new Error(NO_APP);
    const sess = session.current;
    if (!sess) throw new Error(NO_AGENT);
    try {
      await api.chat.request(sess.key, build(sess.key.agentId));
    } catch (error) {
      throw new Error(chatErrorText(error));
    }
  }, []);

  const send = useCallback(
    (text: string) => command((agentId) => ({ type: 'agent.send', agentId, text })),
    [command],
  );
  const interrupt = useCallback(() => command((agentId) => ({ type: 'agent.interrupt', agentId })), [command]);
  const setModel = useCallback(
    (model: string) => command((agentId) => ({ type: 'agent.setModel', agentId, model })),
    [command],
  );
  const setMode = useCallback(
    (mode: PermissionModeId) => command((agentId) => ({ type: 'agent.setMode', agentId, mode })),
    [command],
  );
  const setEffort = useCallback(
    (effort: EffortLevel | null) => command((agentId) => ({ type: 'agent.setEffort', agentId, effort })),
    [command],
  );
  const rename = useCallback(
    (name: string) =>
      command((agentId) => ({ type: 'agent.rename', agentId, name })).catch((error: unknown) => {
        // Um serviço de antes do renomear recusa o pedido com o texto da validação (em inglês).
        if (error instanceof Error && /request\.type/.test(error.message)) throw new Error(RENAME_NOT_SUPPORTED);
        throw error;
      }),
    [command],
  );
  const respond = useCallback(
    (requestId: string, decision: Decision) =>
      command((agentId) => ({ type: 'agent.respond', agentId, requestId, decision })),
    [command],
  );

  return { state, hostInfo, loadError, loadOlder, send, interrupt, setModel, setMode, setEffort, rename, respond };
}
