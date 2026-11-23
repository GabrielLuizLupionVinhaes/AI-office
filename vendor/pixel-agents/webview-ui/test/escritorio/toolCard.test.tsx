// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ChatItem } from '../../src/escritorio/chat/chatReducer.js';
import { ToolCard } from '../../src/escritorio/chat/ToolCard.js';

type ToolItem = Extract<ChatItem, { kind: 'tool' }>;
const tool = (over: Partial<ToolItem> & Pick<ToolItem, 'name' | 'input'>): ToolItem => ({
  kind: 'tool',
  seq: 1,
  toolUseId: 't1',
  result: { isError: false, content: 'ok' },
  ...over,
});

const open = () => fireEvent.click(screen.getByRole('button', { expanded: false }));

describe('ToolCard', () => {
  afterEach(cleanup);

  it('edit shows a diff with counts', () => {
    const { container } = render(
      <ToolCard
        item={tool({
          name: 'Edit',
          input: { file_path: '/p/a.ts', old_string: 'um\ndois\ntres', new_string: 'um\nDOIS\nTRES\nquatro' },
        })}
      />,
    );
    expect(screen.getByText('Editando a.ts')).toBeTruthy();
    open();
    expect(screen.getByText('+3 −2')).toBeTruthy();
    expect(container.querySelectorAll('[data-diff="add"]').length).toBe(3);
    expect(container.querySelectorAll('[data-diff="del"]').length).toBe(2);
    expect(container.querySelectorAll('[data-diff="same"]').length).toBe(1);
  });

  it('write diffs against empty', () => {
    const { container } = render(
      <ToolCard item={tool({ name: 'Write', input: { file_path: '/p/n.txt', content: 'a\nb' } })} />,
    );
    open();
    expect(screen.getByText('+2 −0')).toBeTruthy();
    expect(container.querySelectorAll('[data-diff="del"]').length).toBe(0);
  });

  it('bash shows command and output', () => {
    render(
      <ToolCard
        item={tool({ name: 'Bash', input: { command: 'npm test' }, result: { isError: false, content: '3 passed' } })}
      />,
    );
    open();
    expect(screen.getAllByText('npm test').length).toBeGreaterThan(0);
    expect(screen.getByText('3 passed')).toBeTruthy();
  });

  it('todo list renders checkmarks', () => {
    render(
      <ToolCard
        item={tool({
          name: 'TodoWrite',
          input: {
            todos: [
              { content: 'Feito', status: 'completed', activeForm: 'Fazendo' },
              { content: 'Pendente', status: 'pending', activeForm: 'Pendendo' },
            ],
          },
        })}
      />,
    );
    open();
    expect(screen.getByText('Feito').closest('li')?.getAttribute('data-done')).toBe('true');
    expect(screen.getByText('Pendente').closest('li')?.getAttribute('data-done')).toBe('false');
    expect(screen.getByText('Feito').closest('li')?.textContent).toContain('✓');
  });

  it('error results are highlighted', () => {
    const { container } = render(
      <ToolCard
        item={tool({ name: 'Bash', input: { command: 'x' }, result: { isError: true, content: 'deu ruim' } })}
      />,
    );
    expect(container.firstElementChild?.getAttribute('data-error')).toBe('true');
    open();
    expect(screen.getByText('deu ruim')).toBeTruthy();
  });

  it('shows a running indicator until there is a result', () => {
    render(<ToolCard item={tool({ name: 'Bash', input: { command: 'x' }, result: null })} />);
    expect(screen.getByText('rodando…')).toBeTruthy();
  });

  it('unknown tools fall back to JSON', () => {
    render(<ToolCard item={tool({ name: 'Coisa', input: { a: 1, b: '<b>x</b>' } })} />);
    open();
    expect(screen.getByText(/"a": 1/)).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();
  });
});
