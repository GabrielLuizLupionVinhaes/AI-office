// escritorio-ia: arquivo novo. Painel das salas: `nome — servidor · pasta`, o estado do servidor (com `Conectar`
// quando ele não está conectado) e as ações `Novo agente` e `Conversas antigas` (só com o servidor conectado) e
// `Remover sala` (só sem agentes abertos; a confirmação é na própria linha).
import { useCallback, useEffect, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { Modal } from '../components/ui/Modal.js';
import type { HostView, Room } from './api.js';
import { blockedRemovalText, canRemoveRoom } from './conversationsLogic.js';
import { chipAction, statusText } from './hostsLogic.js';
import { errorText } from './roomLogic.js';
import { useHosts } from './useHosts.js';

/** Sem o servidor conectado, os botões de agente ficam desligados e esta dica aparece. */
export const ROOM_OFFLINE_HINT = 'Conecte o servidor para criar agentes e abrir conversas antigas.';

export function RoomsPanel({
  isOpen,
  onClose,
  onConversations,
  onConnect,
}: {
  isOpen: boolean;
  onClose: () => void;
  onConversations: (room: Room) => void;
  /** `Conectar` de uma sala: o mesmo clique do chip do servidor (pede a senha ou conecta). */
  onConnect: (host: HostView) => void;
}) {
  const api = typeof window !== 'undefined' ? window.escritorio : undefined;
  const hosts = useHosts();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!api) return;
    try {
      const [list, byRoom] = await Promise.all([api.rooms.list(), api.rooms.agentCounts()]);
      setRooms(list);
      setCounts(byRoom);
    } catch (e) {
      setError(errorText(e, 'Não foi possível listar as salas.'));
    }
  }, [api]);

  useEffect(() => {
    if (!isOpen) return;
    setConfirming(null);
    setError(null);
    void refresh();
  }, [isOpen, refresh]);

  if (!api) return null;

  const run = async (action: () => Promise<void>, after?: () => void) => {
    setError(null);
    try {
      await action();
      after?.();
    } catch (e) {
      setError(errorText(e, 'Não foi possível concluir.'));
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Salas" className="min-w-[min(520px,100%)]!">
      <div className="flex flex-col gap-8 px-10 py-4" data-testid="rooms-panel">
        {error && (
          <div role="alert" className="text-xs text-danger" data-testid="rooms-error">
            {error}
          </div>
        )}
        {rooms.length === 0 && <div className="text-xs text-text-muted">Nenhuma sala ainda.</div>}
        <ul className="flex flex-col gap-8 m-0 p-0 list-none">
          {rooms.map((room) => {
            const host = hosts.find((h) => h.alias === room.hostAlias);
            const state = host?.status.state;
            const connected = state === 'connected';
            const canConnect = host !== undefined && !connected && chipAction(host) !== 'none';
            const open = counts[room.roomId] ?? 0;
            return (
              <li
                key={room.roomId}
                className="flex flex-col gap-4 py-2 px-4 border-2 border-border"
                data-testid="room-row"
                data-room-id={room.roomId}
                data-room-name={room.name}
                data-host={room.hostAlias}
              >
                <div className="flex items-baseline justify-between gap-8">
                  <span className="text-sm text-text min-w-0 break-words">{`${room.name} — ${room.hostAlias} · ${room.path}`}</span>
                  <span className="flex items-center gap-8 shrink-0">
                    <span className="text-xs text-text-muted">{state ? statusText(state) : 'servidor desconhecido'}</span>
                    {canConnect && (
                      <Button
                        size="sm"
                        variant="accent"
                        data-testid="room-connect-host"
                        title={host.status.message ?? undefined}
                        onClick={() => onConnect(host)}
                      >
                        Conectar
                      </Button>
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-8">
                  <Button
                    size="sm"
                    data-testid="room-launch"
                    disabled={!connected}
                    title={connected ? undefined : ROOM_OFFLINE_HINT}
                    onClick={() => void run(() => api.rooms.launch(room.roomId), onClose)}
                  >
                    Novo agente
                  </Button>
                  <Button
                    size="sm"
                    data-testid="room-conversations"
                    disabled={!connected}
                    title={connected ? undefined : ROOM_OFFLINE_HINT}
                    onClick={() => onConversations(room)}
                  >
                    Conversas antigas
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!canRemoveRoom(open)}
                    data-testid="room-remove"
                    onClick={() => setConfirming(room.roomId)}
                  >
                    Remover sala
                  </Button>
                </div>
                {!connected && <span className="text-xs text-text-muted">{ROOM_OFFLINE_HINT}</span>}
                {!canRemoveRoom(open) && <span className="text-xs text-text-muted">{blockedRemovalText(open)}</span>}
                {confirming === room.roomId && canRemoveRoom(open) && (
                  <div className="flex items-center gap-8 text-xs text-text">
                    <span>{`Remover a sala ${room.name}?`}</span>
                    <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                      Cancelar
                    </Button>
                    <Button
                      variant="accent"
                      size="sm"
                      data-testid="room-remove-confirm"
                      onClick={() =>
                        void run(
                          () => api.rooms.remove(room.roomId),
                          () => {
                            setConfirming(null);
                            void refresh();
                          },
                        )
                      }
                    >
                      Remover
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}
