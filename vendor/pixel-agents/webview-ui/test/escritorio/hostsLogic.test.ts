import { describe, expect, it, vi } from 'vitest';

import type { HostView } from '../../src/escritorio/api.js';
import {
  chipAction,
  chipTitle,
  confirmTarget,
  disconnectQuestion,
  onChipClick,
  statusText,
  submitPassword,
} from '../../src/escritorio/hostsLogic.js';

function host(
  state: HostView['status']['state'],
  extra: Partial<HostView['status']> = {},
): HostView {
  return {
    alias: 'vps',
    hostName: null,
    user: null,
    inUse: true,
    rememberedPassword: false,
    status: { state, message: null, deferredUpdate: false, serviceVersion: null, ...extra },
  };
}

describe('statusText', () => {
  it('traduz cada estado como na tabela do brief', () => {
    expect(statusText('connected')).toBe('conectado');
    for (const s of ['connecting', 'installing', 'tunneling'] as const)
      expect(statusText(s)).toBe('conectando…');
    expect(statusText('reconnecting')).toBe('reconectando…');
    expect(statusText('needs_password')).toBe('precisa de senha');
    expect(statusText('auth_required')).toBe('precisa de senha');
    expect(statusText('host_key_changed')).toBe('identidade do servidor mudou');
    expect(statusText('unsupported')).toBe('servidor não suportado');
    expect(statusText('error')).toBe('erro');
  });
});

describe('chipAction', () => {
  it('escolhe a ação do clique', () => {
    expect(chipAction('needs_password')).toBe('password');
    expect(chipAction('auth_required')).toBe('password');
    expect(chipAction('connected')).toBe('confirmDisconnect');
    for (const s of ['error', 'unsupported', 'idle'] as const)
      expect(chipAction(s)).toBe('connect');
    expect(chipAction('host_key_changed')).toBe('none');
    expect(chipAction('connecting')).toBe('none');
  });
});

describe('onChipClick', () => {
  const handlers = () => ({ connect: vi.fn(), askPassword: vi.fn(), askDisconnect: vi.fn() });
  it('um chip "conectado" pergunta antes de desconectar (nunca desconecta de uma vez)', () => {
    const h = handlers();
    onChipClick(host('connected'), h);
    expect(h.askDisconnect).toHaveBeenCalledWith('vps');
    expect(h.connect).not.toHaveBeenCalled();
    expect(h.askPassword).not.toHaveBeenCalled();
    expect(disconnectQuestion('vps')).toBe('Desconectar de vps?');
  });
  it('um servidor que já pediu senha abre o diálogo direto (sem tentar só a chave antes)', () => {
    // Como o HostManager mostra um servidor marcado "precisa de senha" e sem senha conhecida.
    const h = handlers();
    const waiting = host('needs_password', { message: 'Digite a senha do servidor.' });
    onChipClick(waiting, h);
    expect(h.askPassword).toHaveBeenCalledWith('vps');
    expect(h.connect).not.toHaveBeenCalled();
    expect(chipTitle(waiting)).toBe('Digite a senha do servidor.');
  });
  it('parado ou em erro conecta; em andamento não faz nada', () => {
    const h = handlers();
    onChipClick(host('idle'), h);
    onChipClick(host('error'), h);
    onChipClick(host('connecting'), h);
    onChipClick(host('host_key_changed'), h);
    expect(h.connect).toHaveBeenCalledTimes(2);
    expect(h.askDisconnect).not.toHaveBeenCalled();
  });
});

describe('confirmTarget', () => {
  it('a pergunta só vale enquanto o servidor continua conectado', () => {
    const list = [host('connected')];
    expect(confirmTarget(list, 'vps')).toBe('vps');
    expect(confirmTarget(list, null)).toBeNull();
    expect(confirmTarget([host('reconnecting')], 'vps')).toBeNull();
    expect(confirmTarget([], 'vps')).toBeNull();
  });
});

describe('chipTitle', () => {
  it('usa a mensagem do estado e avisa de atualização pendente', () => {
    expect(chipTitle(host('error', { message: 'tentativas demais' }))).toBe('tentativas demais');
    expect(chipTitle(host('connected', { deferredUpdate: true }))).toContain(
      'atualização pendente',
    );
    expect(chipTitle(host('connected'))).toBe('');
  });
});

describe('submitPassword', () => {
  it('não faz nada com o campo vazio', () => {
    const onSubmit = vi.fn();
    expect(submitPassword({ value: '', remember: false }, onSubmit)).toEqual({
      value: '',
      remember: false,
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it('envia e limpa o campo (lembrar vem da caixa)', () => {
    const onSubmit = vi.fn();
    const next = submitPassword({ value: 'segredo', remember: true }, onSubmit);
    expect(onSubmit).toHaveBeenCalledWith('segredo', true);
    expect(next.value).toBe('');
  });
});
