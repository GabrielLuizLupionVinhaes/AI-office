// escritorio-ia: arquivo novo. Navegador de pastas remotas (só pastas), via `rooms.listDirs`.
import { useEffect, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import type { DirListing } from './api.js';
import { browserEntries, errorText, loadStartListing } from './roomLogic.js';

export function FolderList({
  listing,
  onOpen,
  onUse,
}: {
  listing: DirListing;
  onOpen: (path: string) => void;
  onUse: (path: string) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="text-xs text-text-muted overflow-hidden text-ellipsis whitespace-nowrap">
        {listing.path}
      </div>
      <div className="flex flex-col max-h-160 overflow-y-auto pixel-scrollbar">
        {browserEntries(listing).map((e) => (
          <button
            key={e.path}
            type="button"
            onClick={() => onOpen(e.path)}
            className="shrink-0 text-sm text-left py-4 px-4 bg-transparent border-none rounded-none cursor-pointer text-text-muted hover:text-text hover:bg-btn-bg overflow-hidden text-ellipsis whitespace-nowrap"
          >
            {e.label}
          </button>
        ))}
      </div>
      <Button type="button" variant="accent" size="sm" onClick={() => onUse(listing.path)}>
        Usar esta pasta
      </Button>
    </div>
  );
}

interface FolderBrowserProps {
  hostAlias: string;
  /** Usuário do servidor, para escolher onde começar (ver `startCandidates`). */
  user: string | null;
  onUse: (path: string) => void;
}

export function FolderBrowser({ hostAlias, user, onUse }: FolderBrowserProps) {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const api = window.escritorio;
    if (!api) return;
    let alive = true;
    setListing(null);
    setError(null);
    loadStartListing(api.rooms.listDirs, hostAlias, user).then(
      (l) => alive && setListing(l),
      (e) => alive && setError(errorText(e, 'Não foi possível listar as pastas.')),
    );
    return () => {
      alive = false;
    };
  }, [hostAlias, user]);

  const open = (path: string) => {
    const api = window.escritorio;
    if (!api) return;
    setError(null);
    api.rooms.listDirs(hostAlias, path).then(setListing, (e) =>
      setError(errorText(e, 'Não foi possível listar as pastas.')),
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <div role="alert" className="text-xs text-danger">
          {error}
        </div>
      )}
      {listing ? (
        <FolderList listing={listing} onOpen={open} onUse={onUse} />
      ) : (
        !error && <span className="text-xs text-text-muted">Carregando…</span>
      )}
    </div>
  );
}
