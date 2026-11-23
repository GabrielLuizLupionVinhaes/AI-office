// escritorio-ia: arquivo novo. Barra discreta com um chip por servidor (com sala ou conectado).
// Clicar num chip conectado pergunta antes (`Desconectar de <alias>?`), num balão junto a ele.
import { useCallback, useEffect, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import type { HostView, Room } from './api.js';
import { ConversationsModal } from './ConversationsModal.js';
import {
  chipTitle,
  confirmTarget,
  dialogStillUseful,
  disconnectQuestion,
  keyLoginAllowed,
  onChipClick,
  statusText,
  visibleHosts,
} from './hostsLogic.js';
import { PasswordDialog } from './PasswordDialog.js';
import { RoomsPanel } from './RoomsPanel.js';
import { useHosts } from './useHosts.js';

const STATE_COLOR: Record<string, string> = {
  connected: 'text-status-success',
  error: 'text-danger',
  host_key_changed: 'text-danger',
  unsupported: 'text-danger',
  needs_password: 'text-status-permission',
  auth_required: 'text-status-permission',
};

function DisconnectConfirm({
  alias,
  onConfirm,
  onCancel,
}: {
  alias: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const question = disconnectQuestion(alias);
  return (
    <div
      role="dialog"
      aria-label={question}
      className="absolute top-full left-0 mt-2 z-30 flex flex-col gap-4 py-4 px-6 bg-bg border-2 border-border text-xs text-text whitespace-nowrap"
    >
      <span>{question}</span>
      <div className="flex items-center justify-end gap-4">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancelar
        </Button>
        <Button variant="accent" size="sm" onClick={onConfirm}>
          Desconectar
        </Button>
      </div>
    </div>
  );
}

export function HostChips({
  hosts,
  onChip,
  confirmFor = null,
  onConfirmDisconnect = () => {},
  onCancelDisconnect = () => {},
}: {
  hosts: HostView[];
  onChip: (host: HostView) => void;
  /** O chip com o balão `Desconectar de <alias>?` aberto. */
  confirmFor?: string | null;
  onConfirmDisconnect?: (alias: string) => void;
  onCancelDisconnect?: () => void;
}) {
  const shown = visibleHosts(hosts);
  if (shown.length === 0) return null;
  return (
    <div className="flex items-center gap-4">
      {shown.map((h) => (
        <div key={h.alias} className="relative">
          <button
            type="button"
            title={chipTitle(h)}
            data-testid="host-chip"
            data-host={h.alias}
            data-state={h.status.state}
            onClick={() => onChip(h)}
            className="flex items-center gap-4 text-xs py-1 px-6 bg-bg border-2 border-border rounded-none cursor-pointer text-text-muted hover:text-text"
          >
            <span>{h.alias}</span>
            <span className={STATE_COLOR[h.status.state] ?? ''}>{statusText(h.status.state)}</span>
            {h.status.deferredUpdate && <span>atualização pendente</span>}
          </button>
          {confirmFor === h.alias && (
            <DisconnectConfirm
              alias={h.alias}
              onConfirm={() => onConfirmDisconnect(h.alias)}
              onCancel={onCancelDisconnect}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/** A barra montada no topo do escritório. Fora do app (sem `window.escritorio`) não aparece. */
export function HostsBar() {
  const api = typeof window !== 'undefined' ? window.escritorio : undefined;
  const hosts = useHosts();
  const [passwordFor, setPasswordFor] = useState<string | null>(null);
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const [roomsOpen, setRoomsOpen] = useState(false);
  const [conversationsRoom, setConversationsRoom] = useState<Room | null>(null);

  const onChip = useCallback(
    (h: HostView) => {
      setConfirmFor(null);
      onChipClick(h, {
        askPassword: (alias) => setPasswordFor(alias),
        connect: (alias) => void api?.hosts.connect(alias).catch(() => {}),
        askDisconnect: (alias) => setConfirmFor(alias),
      });
    },
    [api],
  );
  // O balão só vale enquanto o servidor continua conectado.
  const confirming = confirmTarget(hosts, confirmFor);

  // Fecha o diálogo quando a conexão anda (conectando, conectado) ou o servidor some da lista.
  const passwordHost = hosts.find((h) => h.alias === passwordFor);
  const stillUseful = dialogStillUseful(passwordHost?.status.state);
  useEffect(() => {
    if (passwordFor !== null && !stillUseful) setPasswordFor(null);
  }, [passwordFor, stillUseful]);

  if (!api) return null;
  return (
    <>
      <div className="absolute top-8 left-8 z-20 flex items-center gap-4" data-testid="hosts-bar">
        <Button size="sm" data-testid="rooms-open" onClick={() => setRoomsOpen(true)}>
          Salas
        </Button>
        <HostChips
          hosts={hosts}
          onChip={onChip}
          confirmFor={confirming}
          onConfirmDisconnect={(alias) => {
            setConfirmFor(null);
            void api.hosts.disconnect(alias).catch(() => {});
          }}
          onCancelDisconnect={() => setConfirmFor(null)}
        />
      </div>
      <RoomsPanel
        isOpen={roomsOpen}
        onClose={() => setRoomsOpen(false)}
        onConnect={onChip}
        onConversations={(room) => {
          setRoomsOpen(false);
          setConversationsRoom(room);
        }}
      />
      <ConversationsModal room={conversationsRoom} onClose={() => setConversationsRoom(null)} />
      <PasswordDialog
        alias={passwordFor}
        message={passwordHost?.status.message ?? null}
        allowKeyOnly={keyLoginAllowed(passwordHost)}
        onClose={() => setPasswordFor(null)}
        onSubmit={(alias, password) => {
          void (password ? api.hosts.connect(alias, password) : api.hosts.connect(alias)).catch(() => {});
          setPasswordFor(null);
        }}
      />
    </>
  );
}
