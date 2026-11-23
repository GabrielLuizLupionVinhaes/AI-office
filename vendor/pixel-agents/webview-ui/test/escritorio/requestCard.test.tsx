// @vitest-environment happy-dom
import type { Decision, PendingRequest } from '@escritorio-ia/protocol';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatItem, RequestOutcome } from '../../src/escritorio/chat/chatReducer.js';
import { RequestCard } from '../../src/escritorio/chat/RequestCard.js';

type RequestKind = PendingRequest['kind'];

const item = (
  req: Partial<PendingRequest> & Pick<PendingRequest, 'kind'>,
  outcome: RequestOutcome | null = null,
): Extract<ChatItem, { kind: 'request' }> => ({
  kind: 'request',
  seq: 1,
  outcome,
  request: {
    requestId: 'r1',
    toolName: 'Bash',
    toolUseId: null,
    displayName: null,
    description: null,
    input: { command: 'rm -rf x' },
    canPersist: false,
    ...req,
  },
});
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const enabled = (name: string) => !(screen.getByRole('button', { name }) as HTMLButtonElement).disabled;

describe('RequestCard', () => {
  afterEach(cleanup);

  it('permission buttons send once, session and deny with reason', async () => {
    const onRespond = vi.fn<(id: string, d: Decision) => Promise<void>>().mockResolvedValue(undefined);
    render(<RequestCard item={item({ kind: 'permission' })} onRespond={onRespond} />);
    expect(screen.getByText('rm -rf x')).toBeTruthy();
    click('Permitir');
    await waitFor(() => expect(onRespond).toHaveBeenLastCalledWith('r1', { kind: 'allow', scope: 'once' }));
    await waitFor(() => expect(enabled('Permitir nesta conversa')).toBe(true));
    click('Permitir nesta conversa');
    await waitFor(() => expect(onRespond).toHaveBeenLastCalledWith('r1', { kind: 'allow', scope: 'session' }));
    await waitFor(() => expect(enabled('Negar')).toBe(true));
    click('Negar');
    await waitFor(() =>
      expect(onRespond).toHaveBeenLastCalledWith('r1', { kind: 'deny', message: 'Negado pelo usuário' }),
    );
    await waitFor(() => expect(enabled('Negar')).toBe(true));
    fireEvent.change(screen.getByLabelText('Motivo (opcional)'), { target: { value: 'perigoso' } });
    click('Negar');
    await waitFor(() => expect(onRespond).toHaveBeenLastCalledWith('r1', { kind: 'deny', message: 'perigoso' }));
  });

  it('project button only when canPersist', async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<RequestCard item={item({ kind: 'permission' })} onRespond={onRespond} />);
    expect(screen.queryByRole('button', { name: 'Sempre neste projeto' })).toBeNull();
    rerender(<RequestCard item={item({ kind: 'permission', canPersist: true })} onRespond={onRespond} />);
    click('Sempre neste projeto');
    await waitFor(() => expect(onRespond).toHaveBeenCalledWith('r1', { kind: 'allow', scope: 'project' }));
  });

  it('disables buttons in flight and shows an error, then re-enables', async () => {
    let reject!: (e: Error) => void;
    const onRespond = vi.fn(() => new Promise<void>((_, r) => (reject = r)));
    render(<RequestCard item={item({ kind: 'permission' })} onRespond={onRespond} />);
    click('Permitir');
    expect(enabled('Negar')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Permitir' }));
    expect(onRespond).toHaveBeenCalledTimes(1);
    reject(new Error('Agente não encontrado.'));
    await screen.findByText('Agente não encontrado.');
    expect(enabled('Negar')).toBe(true);
  });

  it('shows the diff preview for Edit', () => {
    const { container } = render(
      <RequestCard
        item={item({
          kind: 'permission',
          toolName: 'Edit',
          input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' },
        })}
        onRespond={vi.fn()}
      />,
    );
    expect(container.querySelectorAll('[data-diff="add"]').length).toBe(1);
  });

  it('question sends single and multi answers keyed by question text', async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    const input = {
      questions: [
        {
          question: 'Qual cor?',
          header: 'Cor',
          multiSelect: false,
          options: [
            { label: 'Azul', description: '' },
            { label: 'Verde', description: '' },
          ],
        },
        {
          question: 'Quais?',
          header: 'Q',
          multiSelect: true,
          options: [
            { label: 'A', description: '' },
            { label: 'B', description: '' },
            { label: 'C', description: '' },
          ],
        },
      ],
    };
    render(<RequestCard item={item({ kind: 'question', toolName: 'AskUserQuestion', input })} onRespond={onRespond} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Verde' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'A' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'C' }));
    click('Responder');
    await waitFor(() =>
      expect(onRespond).toHaveBeenCalledWith('r1', {
        kind: 'answer',
        answers: { 'Qual cor?': 'Verde', 'Quais?': 'A, C' },
      }),
    );
  });

  it('question accepts a free-text answer', async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    const input = {
      questions: [
        { question: 'Qual cor?', header: 'Cor', multiSelect: false, options: [{ label: 'Azul', description: '' }] },
      ],
    };
    render(<RequestCard item={item({ kind: 'question', toolName: 'AskUserQuestion', input })} onRespond={onRespond} />);
    fireEvent.change(screen.getByLabelText('Outra resposta'), { target: { value: 'Roxo' } });
    click('Responder');
    await waitFor(() =>
      expect(onRespond).toHaveBeenCalledWith('r1', { kind: 'answer', answers: { 'Qual cor?': 'Roxo' } }),
    );
  });

  it('plan approve sends the chosen mode; continue planning sends the feedback', async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    render(
      <RequestCard
        item={item({ kind: 'plan', toolName: 'ExitPlanMode', input: { plan: '# Plano\n\n- passo' } })}
        onRespond={onRespond}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Plano' })).toBeTruthy();
    click('Aprovar e aceitar edições');
    await waitFor(() =>
      expect(onRespond).toHaveBeenLastCalledWith('r1', { kind: 'approve_plan', mode: 'acceptEdits' }),
    );
    await waitFor(() => expect(enabled('Aprovar e revisar cada edição')).toBe(true));
    click('Aprovar e revisar cada edição');
    await waitFor(() => expect(onRespond).toHaveBeenLastCalledWith('r1', { kind: 'approve_plan', mode: 'default' }));
    await waitFor(() => expect(enabled('Continuar planejando')).toBe(true));
    click('Continuar planejando');
    await waitFor(() =>
      expect(onRespond).toHaveBeenLastCalledWith('r1', { kind: 'reject_plan', message: 'Continue planejando.' }),
    );
    await waitFor(() => expect(enabled('Continuar planejando')).toBe(true));
    fireEvent.change(screen.getByLabelText('O que mudar no plano'), { target: { value: 'mais testes' } });
    click('Continuar planejando');
    await waitFor(() =>
      expect(onRespond).toHaveBeenLastCalledWith('r1', { kind: 'reject_plan', message: 'mais testes' }),
    );
  });

  it('resolved requests are read-only', () => {
    const onRespond = vi.fn();
    const cases: [RequestKind, RequestOutcome, string][] = [
      ['permission', 'allowed', 'Permitido'],
      ['permission', 'denied', 'Negado'],
      ['question', 'answered', 'Respondido'],
      ['plan', 'cancelled', 'Cancelado'],
    ];
    for (const [kind, outcome, label] of cases) {
      const { unmount } = render(
        <RequestCard
          item={item({ kind, input: kind === 'question' ? { questions: [] } : {} }, outcome)}
          onRespond={onRespond}
        />,
      );
      expect(screen.getByText(label)).toBeTruthy();
      expect(screen.queryAllByRole('button').length).toBe(0);
      unmount();
    }
    expect(onRespond).not.toHaveBeenCalled();
  });
});
