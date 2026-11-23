// escritorio-ia: arquivo novo. Modal "nova sala": servidor, pasta (navegador remoto) e nome.
// Se o servidor escolhido não está conectado, conecta antes (pedindo a senha se preciso); o navegador
// de pastas só aparece quando `hosts.onChange` (via useHosts) o mostra `connected`.
import { useEffect, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { Modal } from '../components/ui/Modal.js';
import { FolderBrowser } from './FolderBrowser.js';
import { chipAction } from './hostsLogic.js';
import { PasswordDialog } from './PasswordDialog.js';
import { defaultRoomName, saveRoom } from './roomLogic.js';
import { useHosts } from './useHosts.js';

interface RoomModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function RoomModal({ isOpen, onClose }: RoomModalProps) {
  const api = typeof window !== 'undefined' ? window.escritorio : undefined;
  const hosts = useHosts();
  const [alias, setAlias] = useState('');
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passwordFor, setPasswordFor] = useState<string | null>(null);

  const host = hosts.find((h) => h.alias === alias);
  const state = host?.status.state;
  const connected = state === 'connected';

  // Abrir limpa tudo; sem servidor escolhido, sugere o primeiro.
  useEffect(() => {
    if (!isOpen) return;
    setPath('');
    setName('');
    setNameTouched(false);
    setError(null);
    setPasswordFor(null);
  }, [isOpen]);
  useEffect(() => {
    if (isOpen && !alias && hosts.length > 0) setAlias(hosts[0].alias);
  }, [isOpen, alias, hosts]);

  // Servidor escolhido e ainda não conectado: conecta (ou pede a senha).
  useEffect(() => {
    if (!isOpen || !api || !state) return;
    const action = chipAction(state);
    if (action === 'password') setPasswordFor(alias);
    else if (state === 'idle') void api.hosts.connect(alias).catch(() => {});
    else if (state === 'connected') setPasswordFor(null);
  }, [isOpen, api, alias, state]);

  const choosePath = (p: string) => {
    setPath(p);
    if (!nameTouched) setName(defaultRoomName(p));
  };

  const save = async () => {
    if (!api) return;
    const r = await saveRoom(api, { hostAlias: alias, path, name });
    if (r.ok) onClose();
    else setError(r.error);
  };

  if (!api) return null;
  const message = host?.status.message ?? null;
  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} title="Nova sala" className="min-w-[min(420px,100%)]!">
        <div className="flex flex-col gap-8 px-10 py-4">
          <label className="flex flex-col gap-2 text-xs text-text-muted">
            Servidor
            <select
              value={alias}
              onChange={(e) => {
                setAlias(e.target.value);
                setPath('');
                setError(null);
              }}
              className="text-sm py-2 px-4 bg-bg border-2 border-border rounded-none text-text"
            >
              {hosts.map((h) => (
                <option key={h.alias} value={h.alias}>
                  {h.alias}
                </option>
              ))}
            </select>
          </label>
          {host && !connected && message && <div className="text-xs text-text-muted">{message}</div>}
          {host && !connected && ['idle', 'connecting', 'installing', 'tunneling', 'reconnecting'].includes(state ?? '') && (
            <span className="text-xs text-text-muted">Conectando ao servidor…</span>
          )}
          {host && !connected && (state === 'needs_password' || state === 'auth_required') && (
            <Button size="sm" onClick={() => setPasswordFor(alias)}>
              Informar a senha
            </Button>
          )}
          <div className="flex flex-col gap-2 text-xs text-text-muted">
            <span>Pasta</span>
            {path && <span className="text-sm text-text">{path}</span>}
            {connected && (
              <FolderBrowser hostAlias={alias} user={host?.user ?? null} onUse={choosePath} />
            )}
          </div>
          <label className="flex flex-col gap-2 text-xs text-text-muted">
            Nome
            <input
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              className="text-sm py-2 px-4 bg-bg border-2 border-border rounded-none text-text"
            />
          </label>
          {error && (
            <div role="alert" className="text-xs text-danger">
              {error}
            </div>
          )}
          <div className="flex items-center justify-end gap-8 pt-4">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancelar
            </Button>
            <Button variant="accent" size="sm" onClick={() => void save()}>
              Salvar
            </Button>
          </div>
        </div>
      </Modal>
      <PasswordDialog
        alias={passwordFor}
        message={message}
        onClose={() => setPasswordFor(null)}
        onSubmit={(a, password) => {
          void api.hosts.connect(a, password).catch(() => {});
          setPasswordFor(null);
        }}
      />
    </>
  );
}
