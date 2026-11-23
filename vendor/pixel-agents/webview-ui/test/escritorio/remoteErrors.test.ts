import { describe, expect, it } from 'vitest';

import { cleanReason, remoteFailureText } from '../../src/escritorio/remoteErrors.js';

describe('remoteFailureText', () => {
  it('a falha ao criar o agente (launchAgent) vira o aviso', () => {
    expect(
      remoteFailureText({
        type: 'directoryRejected',
        path: 'room://r1',
        reason: 'O servidor vps-a está offline.',
        launch: true,
      }),
    ).toBe('Não foi possível criar o agente: O servidor vps-a está offline.');
  });
  it('a falha ao fechar o agente também', () => {
    expect(
      remoteFailureText({ type: 'agentCloseRejected', id: 3, reason: 'Sem conexão com o serviço.' }),
    ).toBe('Não foi possível fechar o agente: Sem conexão com o serviço.');
  });
  it('uma recusa do editor de Directory e as outras mensagens não', () => {
    expect(remoteFailureText({ type: 'directoryRejected', path: '/a', reason: 'x' })).toBeNull();
    expect(
      remoteFailureText({ type: 'directoryRejected', path: '/a', reason: 'x', launch: 'sim' }),
    ).toBeNull();
    expect(remoteFailureText({ type: 'agentClosed', id: 3 })).toBeNull();
    expect(remoteFailureText(null)).toBeNull();
    expect(remoteFailureText('directoryRejected')).toBeNull();
  });
});

describe('cleanReason', () => {
  it('só a primeira linha: nunca uma pilha', () => {
    expect(cleanReason('Agente ocupado.\n    at Object.request (serviceClient.ts:10:5)')).toBe(
      'Agente ocupado.',
    );
    expect(cleanReason('Error: tempo esgotado\r\n    at x')).toBe('Error: tempo esgotado');
  });
  it('nunca um token', () => {
    const token = 'ab'.repeat(32);
    const text = cleanReason(`falhou em ws://127.0.0.1:1/ws?token=${token} (${token})`);
    expect(text).not.toContain(token);
    expect(text).toContain('<oculto>');
  });
  it('vazio, de outro tipo ou comprido demais', () => {
    expect(cleanReason('')).toBe('erro desconhecido');
    expect(cleanReason(undefined)).toBe('erro desconhecido');
    expect(cleanReason(42)).toBe('erro desconhecido');
    const long = cleanReason('x'.repeat(1000));
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long.endsWith('…')).toBe(true);
  });
});
