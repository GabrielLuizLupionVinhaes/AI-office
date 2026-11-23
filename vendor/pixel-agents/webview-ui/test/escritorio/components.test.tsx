import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { HostView } from '../../src/escritorio/api.js';
import { ErrorBanner } from '../../src/escritorio/ErrorBanner.js';
import { FolderList } from '../../src/escritorio/FolderBrowser.js';
import { HostChips } from '../../src/escritorio/HostsBar.js';
import { PasswordForm } from '../../src/escritorio/PasswordDialog.js';
import { RoomHostControls } from '../../src/escritorio/RoomModal.js';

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
  it('confirma antes de desconectar, num balão junto ao chip', () => {
    const hosts = [h('alfa', 'connected'), h('beta', 'connected')];
    const asking = renderToStaticMarkup(
      <HostChips
        hosts={hosts}
        onChip={() => {}}
        confirmFor="alfa"
        onConfirmDisconnect={() => {}}
        onCancelDisconnect={() => {}}
      />,
    );
    expect(asking).toContain('Desconectar de alfa?');
    expect(asking).not.toContain('Desconectar de beta?');
    expect(asking).toContain('>Desconectar<');
    expect(asking).toContain('>Cancelar<');
    const idle = renderToStaticMarkup(<HostChips hosts={hosts} onChip={() => {}} />);
    expect(idle).not.toContain('Desconectar');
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

describe('PasswordForm: primeira conexão', () => {
  it('explica que a senha fica em branco para quem entra com chave SSH', () => {
    const props = {
      alias: 'vps', message: null, value: '', remember: false,
      onValue: () => {}, onRemember: () => {}, onSubmit: () => {}, onCancel: () => {},
    };
    const first = renderToStaticMarkup(<PasswordForm {...props} allowKeyOnly />);
    expect(first).toContain('Deixe em branco se este servidor entra com chave SSH.');
    expect(renderToStaticMarkup(<PasswordForm {...props} />)).not.toContain('chave SSH');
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

describe('RoomHostControls', () => {
  const render = (step: Parameters<typeof RoomHostControls>[0]['step'], message: string | null = null) =>
    renderToStaticMarkup(
      <RoomHostControls step={step} message={message} onConnect={() => {}} onPassword={() => {}} />,
    );
  it('um servidor parado mostra o botão Conectar (nada conecta sozinho)', () => {
    const html = render('connect', 'Sem conexão com o servidor.');
    expect(html).toContain('Conectar');
    expect(html).toContain('Sem conexão com o servidor.');
    expect(html).not.toContain('Conectando ao servidor');
  });
  it('pede a senha por botão; em andamento só avisa', () => {
    expect(render('password')).toContain('Informar a senha');
    expect(render('password')).not.toContain('>Conectar<');
    expect(render('wait')).toContain('Conectando ao servidor…');
    expect(render('wait')).not.toContain('<button');
  });
  it('sem servidor escolhido ou já conectado, nenhum controle', () => {
    expect(render('choose')).toBe('');
    expect(render('browse')).toBe('');
  });
});

describe('ErrorBanner', () => {
  it('mostra o aviso com um botão para dispensar', () => {
    const html = renderToStaticMarkup(
      <ErrorBanner
        message="Não foi possível criar o agente: O servidor vps-a está offline."
        onDismiss={() => {}}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Não foi possível criar o agente: O servidor vps-a está offline.');
    expect(html).toContain('title="Dispensar"');
  });
  it('sem aviso não mostra nada', () => {
    expect(renderToStaticMarkup(<ErrorBanner message={null} onDismiss={() => {}} />)).toBe('');
  });
});
