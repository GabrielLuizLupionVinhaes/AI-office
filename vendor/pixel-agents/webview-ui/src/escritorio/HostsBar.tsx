// escritorio-ia: arquivo novo. Barra discreta com um chip por servidor (com sala ou conectado).
import { useCallback, useEffect, useState } from 'react';

import type { HostView } from './api.js';
import { chipAction, chipTitle, statusText, visibleHosts } from './hostsLogic.js';
import { PasswordDialog } from './PasswordDialog.js';
import { useHosts } from './useHosts.js';

const STATE_COLOR: Record<string, string> = {
  connected: 'text-status-success',
  error: 'text-danger',
  host_key_changed: 'text-danger',
  unsupported: 'text-danger',
  needs_password: 'text-status-permission',
  auth_required: 'text-status-permission',
};

export function HostChips({
  hosts,
  onChip,
}: {
  hosts: HostView[];
  onChip: (host: HostView) => void;
}) {
  const shown = visibleHosts(hosts);
  if (shown.length === 0) return null;
  return (
    <div className="flex items-center gap-4">
      {shown.map((h) => (
        <button
          key={h.alias}
          type="button"
          title={chipTitle(h)}
          onClick={() => onChip(h)}
          className="flex items-center gap-4 text-xs py-1 px-6 bg-bg border-2 border-border rounded-none cursor-pointer text-text-muted hover:text-text"
        >
          <span>{h.alias}</span>
          <span className={STATE_COLOR[h.status.state] ?? ''}>{statusText(h.status.state)}</span>
          {h.status.deferredUpdate && <span>atualização pendente</span>}
        </button>
      ))}
    </div>
  );
}

/** A barra montada no topo do escritório. Fora do app (sem `window.escritorio`) não aparece. */
export function HostsBar() {
  const api = typeof window !== 'undefined' ? window.escritorio : undefined;
  const hosts = useHosts();
  const [passwordFor, setPasswordFor] = useState<string | null>(null);

  const onChip = useCallback(
    (h: HostView) => {
      const action = chipAction(h.status.state);
      if (action === 'password') setPasswordFor(h.alias);
      else if (action === 'connect') void api?.hosts.connect(h.alias).catch(() => {});
      else if (action === 'disconnect') void api?.hosts.disconnect(h.alias).catch(() => {});
    },
    [api],
  );

  // Fecha o diálogo quando o servidor deixa de pedir senha (conectou ou falhou de outro jeito).
  const passwordHost = hosts.find((h) => h.alias === passwordFor);
  const stillNeeds =
    passwordHost?.status.state === 'needs_password' || passwordHost?.status.state === 'auth_required';
  useEffect(() => {
    if (passwordFor !== null && !stillNeeds) setPasswordFor(null);
  }, [passwordFor, stillNeeds]);

  if (!api) return null;
  return (
    <>
      <div className="absolute top-8 left-8 z-20">
        <HostChips hosts={hosts} onChip={onChip} />
      </div>
      <PasswordDialog
        alias={passwordFor}
        message={passwordHost?.status.message ?? null}
        onClose={() => setPasswordFor(null)}
        onSubmit={(alias, password) => {
          void api.hosts.connect(alias, password).catch(() => {});
          setPasswordFor(null);
        }}
      />
    </>
  );
}
