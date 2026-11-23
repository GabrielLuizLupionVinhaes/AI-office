// escritorio-ia: arquivo novo. Conversas antigas do servidor (`sessions.list`, de 30 em 30) para um agente novo da sala.
// Ao escolher uma, as duas opções ficam disponíveis; o padrão é a cópia quando a conversa mudou há menos de 10
// minutos (pode estar aberta no VS Code), senão continuar.
import { useCallback, useEffect, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { Modal } from '../components/ui/Modal.js';
import type { Room, SessionSummary } from './api.js';
import { defaultFork, isRecent, SESSIONS_PAGE, sessionMeta } from './conversationsLogic.js';
import { errorText } from './roomLogic.js';

export function ConversationsModal({
  room,
  onClose,
  now = Date.now,
}: {
  room: Room | null;
  onClose: () => void;
  now?: () => number;
}) {
  const api = typeof window !== 'undefined' ? window.escritorio : undefined;
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<SessionSummary | null>(null);
  const [importing, setImporting] = useState(false);

  const roomId = room?.roomId ?? null;
  const load = useCallback(
    async (offset: number) => {
      if (!api || roomId === null) return;
      setLoading(true);
      setError(null);
      try {
        const page = await api.rooms.listSessions(roomId, offset, SESSIONS_PAGE);
        setSessions((prev) => (offset === 0 ? page.sessions : [...prev, ...page.sessions]));
        setHasMore(page.hasMore);
      } catch (e) {
        setError(errorText(e, 'Não foi possível listar as conversas.'));
      } finally {
        setLoading(false);
      }
    },
    [api, roomId],
  );

  // Abrir (outra sala) recomeça do zero.
  useEffect(() => {
    setSessions([]);
    setHasMore(false);
    setChosen(null);
    setError(null);
    setImporting(false);
    if (roomId !== null) void load(0);
  }, [roomId, load]);

  if (!api || !room) return null;

  const current = now();
  const doImport = async (s: SessionSummary, fork: boolean) => {
    setImporting(true);
    setError(null);
    try {
      await api.rooms.importSession(room.roomId, s.sessionId, fork);
      onClose();
    } catch (e) {
      setError(errorText(e, 'Não foi possível abrir a conversa.'));
      setImporting(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title={`Conversas antigas — ${room.name}`} className="min-w-[min(520px,100%)]!">
      <div
        className="flex flex-col gap-8 px-10 py-4 max-h-[70vh] overflow-auto"
        data-testid="conversations-modal"
        data-loading={loading ? 'true' : 'false'}
      >
        {error && (
          <div role="alert" className="text-xs text-danger" data-testid="conversations-error">
            {error}
          </div>
        )}
        {!loading && !error && sessions.length === 0 && (
          <div className="text-xs text-text-muted">Nenhuma conversa antiga nesta pasta.</div>
        )}
        <ul className="flex flex-col gap-4 m-0 p-0 list-none">
          {sessions.map((s) => (
            <li key={s.sessionId} className="flex flex-col gap-2">
              <button
                type="button"
                data-testid="session-item"
                data-session-id={s.sessionId}
                data-last-modified={s.lastModified}
                data-file-size={s.fileSize ?? ''}
                onClick={() => setChosen(s)}
                className={`flex flex-col items-start gap-1 text-left py-2 px-4 bg-bg border-2 rounded-none cursor-pointer text-text ${
                  chosen?.sessionId === s.sessionId ? 'border-accent' : 'border-border'
                }`}
              >
                <span className="text-sm">{s.title}</span>
                <span className="text-xs text-text-muted">{sessionMeta(s, current)}</span>
              </button>
              {chosen?.sessionId === s.sessionId && (
                <ImportChoice
                  session={s}
                  now={current}
                  busy={importing}
                  onChoose={(fork) => void doImport(s, fork)}
                />
              )}
            </li>
          ))}
        </ul>
        {loading && <div className="text-xs text-text-muted">Carregando…</div>}
        {hasMore && !loading && (
          <Button size="sm" data-testid="sessions-more" onClick={() => void load(sessions.length)}>
            Carregar mais
          </Button>
        )}
      </div>
    </Modal>
  );
}

function ImportChoice({
  session,
  now,
  busy,
  onChoose,
}: {
  session: SessionSummary;
  now: number;
  busy: boolean;
  onChoose: (fork: boolean) => void;
}) {
  const fork = defaultFork(session.lastModified, now);
  return (
    <div className="flex flex-col gap-4 py-2 px-4 border-2 border-border">
      {isRecent(session.lastModified, now) && (
        <span className="text-xs text-text-muted">Esta conversa mudou há pouco e pode estar aberta no VS Code.</span>
      )}
      <div className="flex items-center gap-8">
        <Button
          size="sm"
          variant={fork ? 'accent' : 'default'}
          data-default={fork ? 'true' : 'false'}
          data-testid="session-fork"
          disabled={busy}
          onClick={() => onChoose(true)}
        >
          Abrir uma cópia
        </Button>
        <Button
          size="sm"
          variant={fork ? 'default' : 'accent'}
          data-default={fork ? 'false' : 'true'}
          data-testid="session-continue"
          disabled={busy}
          onClick={() => onChoose(false)}
        >
          Continuar a conversa
        </Button>
      </div>
    </div>
  );
}
