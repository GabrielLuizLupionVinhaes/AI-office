// escritorio-ia: arquivo novo. Estado da gaveta de chat: qual agente remoto está aberto, largura,
// foco informado ao app, estado do servidor e cabeçalho.
import type { MouseEvent as ReactMouseEvent } from 'react';
import { useCallback, useEffect, useState } from 'react';

import { TERMINAL_DRAWER_DEFAULT_WIDTH_PX } from '../constants.js';
import { clampDrawerWidth } from '../hooks/drawerWidth.js';
import type { AgentKey, AgentSummary, Room } from './api.js';
import { applyChatFocus, chatHeader, type ChatHeader, openChatFor } from './chatLogic.js';
import { useHosts } from './useHosts.js';

interface Opened {
  officeAgentId: number;
  key: AgentKey;
}

export interface ChatDrawerController {
  isOpen: boolean;
  header: ChatHeader | null;
  widthPx: number;
  /** Abre o chat deste personagem se for um agente remoto; false (nada muda) se não for. */
  open: (officeAgentId: number) => Promise<boolean>;
  close: () => void;
  onResizeStart: (e: ReactMouseEvent) => void;
}

const sameKey = (a: AgentKey, b: AgentKey) =>
  a.hostAlias === b.hostAlias && a.agentId === b.agentId;

export function useChatDrawer({ besidePx = 0 }: { besidePx?: number } = {}): ChatDrawerController {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [summary, setSummary] = useState<AgentSummary | null>(null);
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
    setSummary(null);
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

  // Nome e estado do agente (resumos), e as salas (para mostrar `servidor · pasta`).
  useEffect(() => {
    const api = window.escritorio;
    if (!api || !key) return;
    let alive = true;
    void api.rooms
      .list()
      .then((r) => alive && setRooms(r))
      .catch(() => {});
    const off = api.chat.onAgentSummary((k, s) => {
      if (sameKey(k, key)) setSummary(s);
    });
    return () => {
      alive = false;
      off();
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

  let header: ChatHeader | null = null;
  if (opened) {
    const cwd = summary?.cwd ?? '';
    const room = rooms.find(
      (r) =>
        r.hostAlias === opened.key.hostAlias &&
        (cwd === '' || cwd === r.path || cwd.startsWith(`${r.path}/`)),
    );
    header = chatHeader({
      name: summary?.name ?? `Agente ${opened.officeAgentId}`,
      hostAlias: opened.key.hostAlias,
      roomPath: room?.path ?? cwd,
      agentState: summary?.state ?? 'idle',
      hostState: hosts.find((h) => h.alias === opened.key.hostAlias)?.status.state,
    });
  }

  return {
    isOpen: opened !== null,
    header,
    widthPx,
    open,
    close,
    onResizeStart,
  };
}
