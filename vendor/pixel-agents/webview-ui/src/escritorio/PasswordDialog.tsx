// escritorio-ia: arquivo novo. Diálogo de senha de um servidor. A senha vive só no estado local do
// diálogo: é limpa ao enviar e ao fechar, e nunca vai para console, localStorage ou URL.
import { useEffect, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { Modal } from '../components/ui/Modal.js';
import { EMPTY_PASSWORD_FORM, submitPassword } from './hostsLogic.js';

interface PasswordFormProps {
  alias: string;
  message: string | null;
  /** O app ainda não sabe se o servidor pede senha: em branco, conecta só com a chave SSH. */
  allowKeyOnly?: boolean;
  value: string;
  remember: boolean;
  onValue: (v: string) => void;
  onRemember: (v: boolean) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

export function PasswordForm({
  alias,
  message,
  allowKeyOnly = false,
  value,
  remember,
  onValue,
  onRemember,
  onSubmit,
  onCancel,
}: PasswordFormProps) {
  return (
    <form
      className="flex flex-col gap-8 px-10 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <span className="text-sm text-text">Senha de {alias}</span>
      {message && (
        <div role="alert" className="text-xs text-danger" data-testid="password-message">
          {message}
        </div>
      )}
      <input
        type="password"
        autoComplete="off"
        data-testid="password-input"
        autoFocus
        value={value}
        onChange={(e) => onValue(e.target.value)}
        className="text-sm py-2 px-4 bg-bg border-2 border-border rounded-none text-text"
      />
      {allowKeyOnly && (
        <span className="text-xs text-text-muted" data-testid="password-key-hint">
          Deixe em branco se este servidor entra com chave SSH.
        </span>
      )}
      <label className="flex items-center gap-4 text-xs text-text-muted">
        <input
          type="checkbox"
          data-testid="password-remember"
          checked={remember}
          onChange={(e) => onRemember(e.target.checked)}
        />
        Lembrar neste PC (criptografada pelo Windows)
      </label>
      <div className="flex items-center justify-end gap-8 pt-4">
        <Button type="button" variant="ghost" size="sm" data-testid="password-cancel" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" variant="accent" size="sm" data-testid="password-submit">
          Conectar
        </Button>
      </div>
    </form>
  );
}

interface PasswordDialogProps {
  /** Servidor pedindo senha, ou null com o diálogo fechado. */
  alias: string | null;
  message: string | null;
  /** O campo em branco conecta só com a chave SSH (`onSubmit` com `null`). */
  allowKeyOnly?: boolean;
  onSubmit: (alias: string, password: { value: string; remember: boolean } | null) => void;
  onClose: () => void;
}

export function PasswordDialog({ alias, message, allowKeyOnly = false, onSubmit, onClose }: PasswordDialogProps) {
  const [form, setForm] = useState(EMPTY_PASSWORD_FORM);
  // Fechar (ou trocar de servidor) apaga o que foi digitado.
  useEffect(() => {
    setForm(EMPTY_PASSWORD_FORM);
  }, [alias]);

  const close = () => {
    setForm(EMPTY_PASSWORD_FORM);
    onClose();
  };

  return (
    <Modal isOpen={alias !== null} onClose={close} title="Senha do servidor" zIndex={60}>
      {alias !== null && (
        <PasswordForm
          alias={alias}
          message={message}
          allowKeyOnly={allowKeyOnly}
          value={form.value}
          remember={form.remember}
          onValue={(value) => setForm((f) => ({ ...f, value }))}
          onRemember={(remember) => setForm((f) => ({ ...f, remember }))}
          onCancel={close}
          onSubmit={() => {
            const next = submitPassword(
              form,
              (value, remember) => onSubmit(alias, { value, remember }),
              allowKeyOnly ? () => onSubmit(alias, null) : undefined,
            );
            setForm(next);
          }}
        />
      )}
    </Modal>
  );
}
