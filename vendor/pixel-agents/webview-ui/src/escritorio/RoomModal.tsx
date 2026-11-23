// escritorio-ia: arquivo novo. Modal "nova sala": servidor, pasta (navegador remoto) e nome.
// Abre sem servidor escolhido e nunca conecta sozinho: os servidores são compartilhados, e conectar instala e
// inicia o serviço lá. Para o servidor escolhido há o botão `Conectar` (ou `Informar a senha`); o navegador de
// pastas só aparece quando `hosts.onChange` (via useHosts) o mostra `connected`.
import { useEffect, useMemo, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { Modal } from '../components/ui/Modal.js';
import { FolderBrowser } from './FolderBrowser.js';
import { PasswordDialog } from './PasswordDialog.js';
import { dialogStillUseful, keyLoginAllowed } from './hostsLogic.js';
import {
  createRoomModalController,
  defaultRoomName,
  openRoomForm,
  ROOM_HOST_PLACEHOLDER,
  roomConnectAction,
  type RoomForm,
  type RoomHostStep,
  roomHostStep,
  saveRoom,
} from './roomLogic.js';
import { useHosts } from './useHosts.js';

interface RoomModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** O controle do servidor escolhido: só botões (conectar é sempre um clique). */
export function RoomHostControls({
  step,
  message,
  onConnect,
  onPassword,
}: {
  step: RoomHostStep;
  message: string | null;
  onConnect: () => void;
  onPassword: () => void;
}) {
  if (step === 'choose' || step === 'browse') return null;
  return (
    <div className="flex flex-col items-start gap-4">
      {message && <div className="text-xs text-text-muted">{message}</div>}
      {step === 'connect' && !message && (
        <div className="text-xs text-text-muted">Conecte para escolher a pasta no servidor.</div>
      )}
      {step === 'connect' && (
        <Button size="sm" data-testid="room-connect" onClick={onConnect}>
          Conectar
        </Button>
      )}
      {step === 'password' && (
        <Button size="sm" data-testid="room-password" onClick={onPassword}>
          Informar a senha
        </Button>
      )}
      {step === 'wait' && <span className="text-xs text-text-muted">Conectando ao servidor…</span>}
    </div>
  );
}

export function RoomModal({ isOpen, onClose }: RoomModalProps) {
  const api = typeof window !== 'undefined' ? window.escritorio : undefined;
  const modal = useMemo(() => (api ? createRoomModalController(api) : null), [api]);
  const hosts = useHosts();
  const [form, setForm] = useState<RoomForm>(openRoomForm);
  const [passwordFor, setPasswordFor] = useState<string | null>(null);
  const [typedPath, setTypedPath] = useState('');

  const host = hosts.find((h) => h.alias === form.alias);
  const step = roomHostStep(host);
  const connected = step === 'browse';

  // Abrir limpa tudo, sem servidor escolhido.
  useEffect(() => {
    if (!isOpen) return;
    setForm(openRoomForm());
    setPasswordFor(null);
    setTypedPath('');
  }, [isOpen]);
  // A conexão andou (conectando, conectado) ou o servidor saiu da lista: fecha o diálogo.
  const stillUseful = dialogStillUseful(host?.status.state);
  useEffect(() => {
    if (passwordFor !== null && !stillUseful) setPasswordFor(null);
  }, [passwordFor, stillUseful]);

  if (!api || !modal) return null;

  const choosePath = (p: string) =>
    setForm((f) => ({ ...f, path: p, name: f.nameTouched ? f.name : defaultRoomName(p) }));

  const save = async () => {
    const r = await saveRoom(api, { hostAlias: form.alias, path: form.path, name: form.name });
    if (r.ok) onClose();
    else setForm((f) => ({ ...f, error: r.error }));
  };

  const message = host?.status.message ?? null;
  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} title="Nova sala" className="min-w-[min(420px,100%)]!">
        <div className="flex flex-col gap-8 px-10 py-4" data-testid="room-modal" data-step={step}>
          <label className="flex flex-col gap-2 text-xs text-text-muted">
            Servidor
            <select
              data-testid="room-host"
              value={form.alias}
              onChange={(e) => {
                const alias = e.target.value;
                setForm((f) => modal.select(f, alias));
              }}
              className="text-sm py-2 px-4 bg-bg border-2 border-border rounded-none text-text"
            >
              <option value="" disabled>
                {ROOM_HOST_PLACEHOLDER}
              </option>
              {hosts.map((h) => (
                <option key={h.alias} value={h.alias}>
                  {h.alias}
                </option>
              ))}
            </select>
          </label>
          <RoomHostControls
            step={step}
            message={message}
            onConnect={() => {
              if (roomConnectAction(host) === 'password') setPasswordFor(form.alias);
              else void modal.connect(host);
            }}
            onPassword={() => setPasswordFor(form.alias)}
          />
          <div className="flex flex-col gap-2 text-xs text-text-muted">
            <span>Pasta</span>
            {form.path && (
              <span className="text-sm text-text" data-testid="room-path">
                {form.path}
              </span>
            )}
            {connected && (
              <FolderBrowser hostAlias={form.alias} user={host?.user ?? null} onUse={choosePath} />
            )}
            {/* Digitar caminho: só texto, nunca conecta (o navegador acima só aparece com o servidor conectado). */}
            <div className="flex items-center gap-4">
              <input
                type="text"
                aria-label="Digitar caminho"
                data-testid="room-path-input"
                placeholder="Digitar caminho, ex.: /home/ana/projeto"
                value={typedPath}
                onChange={(e) => setTypedPath(e.target.value)}
                className="flex-1 min-w-0 text-sm py-2 px-4 bg-bg border-2 border-border rounded-none text-text"
              />
              <Button
                size="sm"
                data-testid="room-path-use"
                onClick={() => setForm((f) => modal.typePath(f, typedPath))}
              >
                Usar caminho
              </Button>
            </div>
          </div>
          <label className="flex flex-col gap-2 text-xs text-text-muted">
            Nome
            <input
              type="text"
              data-testid="room-name"
              value={form.name}
              onChange={(e) => {
                const name = e.target.value;
                setForm((f) => ({ ...f, name, nameTouched: true }));
              }}
              className="text-sm py-2 px-4 bg-bg border-2 border-border rounded-none text-text"
            />
          </label>
          {form.error && (
            <div role="alert" className="text-xs text-danger" data-testid="room-error">
              {form.error}
            </div>
          )}
          <div className="flex items-center justify-end gap-8 pt-4">
            <Button variant="ghost" size="sm" data-testid="room-cancel" onClick={onClose}>
              Cancelar
            </Button>
            <Button variant="accent" size="sm" data-testid="room-save" onClick={() => void save()}>
              Salvar
            </Button>
          </div>
        </div>
      </Modal>
      <PasswordDialog
        alias={passwordFor}
        message={message}
        allowKeyOnly={keyLoginAllowed(host)}
        onClose={() => setPasswordFor(null)}
        onSubmit={(a, password) => {
          void (password ? api.hosts.connect(a, password) : api.hosts.connect(a)).catch(() => {});
          setPasswordFor(null);
        }}
      />
    </>
  );
}
