import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { HostView } from '../../src/escritorio/api.js';
import { FolderList } from '../../src/escritorio/FolderBrowser.js';
import { HostChips } from '../../src/escritorio/HostsBar.js';
import { PasswordForm } from '../../src/escritorio/PasswordDialog.js';

const h = (
  alias: string,
  state: HostView['status']['state'],
  inUse = true,
  message: string | null = null,
): HostView => ({
  alias,
  hostName: null,
  user: null,
  inUse,
  rememberedPassword: false,
  status: { state, message, deferredUpdate: false, serviceVersion: null },
});

describe('HostChips', () => {
  it('mostra um chip por servidor em uso ou conectado, com o estado', () => {
    const html = renderToStaticMarkup(
      <HostChips
        hosts={[h('alfa', 'connected', false), h('beta', 'needs_password'), h('gama', 'idle', false)]}
        onChip={() => {}}
      />,
    );
    expect(html).toContain('alfa');
    expect(html).toContain('conectado');
    expect(html).toContain('beta');
    expect(html).toContain('precisa de senha');
    expect(html).not.toContain('gama');
  });
  it('põe a mensagem como dica', () => {
    const html = renderToStaticMarkup(
      <HostChips hosts={[h('a', 'error', true, 'Deu ruim')]} onChip={() => {}} />,
    );
    expect(html).toContain('title="Deu ruim"');
  });
});

describe('PasswordForm', () => {
  it('traz os textos do brief e a caixa desmarcada', () => {
    const html = renderToStaticMarkup(
      <PasswordForm
        alias="vps"
        message="Senha recusada pelo servidor. Digite a senha novamente."
        value=""
        remember={false}
        onValue={() => {}}
        onRemember={() => {}}
        onSubmit={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(html).toContain('type="password"');
    expect(html).toContain('Lembrar neste PC (criptografada pelo Windows)');
    expect(html).not.toContain('checked');
    expect(html).toContain('Conectar');
    expect(html).toContain('Cancelar');
    expect(html).toContain('Senha recusada pelo servidor.');
  });
});

describe('FolderList', () => {
  it('lista o pai e as pastas, com "Usar esta pasta"', () => {
    const html = renderToStaticMarkup(
      <FolderList
        listing={{ path: '/a', parent: '/', dirs: [{ name: 'xis', path: '/a/xis' }] }}
        onOpen={() => {}}
        onUse={() => {}}
      />,
    );
    expect(html).toContain('..');
    expect(html).toContain('xis');
    expect(html).toContain('Usar esta pasta');
    expect(html).toContain('/a');
  });
});
