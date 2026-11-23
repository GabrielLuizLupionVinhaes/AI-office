// escritorio-ia: arquivo novo. Estado da gaveta de chat: qual agente remoto está aberto, largura,
// foco informado ao app, estado do servidor e cabeçalho.
import type { MouseEvent as ReactMouseEvent } from 'react';
import { useCallback, useEffect, useState } from 'react';

import { TERMINAL_DRAWER_DEFAULT_WIDTH_PX } from '../constants.js';
import { clampDrawerWidth } from '../hooks/drawerWidth.js';
import type { AgentKey, AgentSummary, Room } from './api.js';
import {
  applyChatFocus,
  type ChatHeader,
  followSummary,
  headerFor,
  openChatFor,
} from './chatLogic.js';
import { useHosts } from './useHosts.js';

interface Opened {
  officeAgentId: number;
  key: AgentKey;
}

export interface ChatDrawerController {
  isOpen: boolean;
  header: ChatHeader | null;
  /** O agente remoto aberto (o chat dele), ou null. */
  agentKey: AgentKey | null;
  widthPx: number;
  /** Abre o chat deste personagem se for um agente remoto; false (nada muda) se não for. */
  open: (officeAgentId: number) => Promise<boolean>;
  close: () => void;
  onResizeStart: (e: ReactMouseEvent) => void;
}

export function useChatDrawer({ besidePx = 0 }: { besidePx?: number } = {}): ChatDrawerController {
  const [opened, setOpened] = useState<Opened | null>(null);
  // O resumo vale só para o agente de que veio: trocar de agente não mostra o do anterior, e reabrir o mesmo
  // mantém o dele (a assinatura continua a mesma).
  const [latest, setLatest] = useState<{ keyId: string; summary: AgentSummary } | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const hosts = useHosts();
  const [preferredWidthPx, setPreferredWidthPx] = useState(TERMINAL_DRAWER_DEFAULT_WIDTH_PX);
  const [viewportPx, setViewportPx] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setViewportPx(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const widthPx = clampDrawerWidth(preferredWidthPx, viewportPx, besidePx);

  const open = useCallback(async (officeAgentId: number) => {
    const key = await openChatFor(window.escritorio, officeAgentId);
    if (!key) return false;
    setOpened({ officeAgentId, key });
    return true;
  }, []);
  const close = useCallback(() => setOpened(null), []);

  // Avisos clicados e agentes recém-lançados abrem o chat.
  useEffect(() => {
    const api = window.escritorio;
    if (!api) return;
    return api.onOpenChat((id) => void open(id));
  }, [open]);

  // Foco para os avisos: informado ao abrir, null ao fechar ou desmontar.
  const key = opened?.key ?? null;
  const keyId = key ? `${key.hostAlias}/${key.agentId}` : null;
  useEffect(() => applyChatFocus(window.escritorio, key), [keyId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Nome e estado do agente (o último resumo que o app viu, ao abrir, e os novos), e as salas (para mostrar
  // `servidor · pasta`).
  useEffect(() => {
    const api = window.escritorio;
    if (!api || !key) return;
    let alive = true;
    void api.rooms
      .list()
      .then((r) => alive && setRooms(r))
      .catch(() => {});
    const id = `${key.hostAlias}/${key.agentId}`;
    const stop = followSummary(api, key, (summary) => setLatest({ keyId: id, summary }));
    return () => {
      alive = false;
      stop();
    };
  }, [keyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const onResizeStart = useCallback(
    (e: ReactMouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = widthPx;
      const onMove = (ev: MouseEvent) =>
        setPreferredWidthPx(
          clampDrawerWidth(startWidth + (startX - ev.clientX), window.innerWidth, besidePx),
        );
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        document.body.style.userSelect = '';
      };
      document.body.style.userSelect = 'none';
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [widthPx, besidePx],
  );

  const header: ChatHeader | null = opened
    ? headerFor({
        officeAgentId: opened.officeAgentId,
        key: opened.key,
        summary: latest && latest.keyId === keyId ? latest.summary : null,
        rooms,
        hostState: hosts.find((h) => h.alias === opened.key.hostAlias)?.status.state,
      })
    : null;

  return {
    isOpen: opened !== null,
    header,
    agentKey: key,
    widthPx,
    open,
    close,
    onResizeStart,
  };
}
