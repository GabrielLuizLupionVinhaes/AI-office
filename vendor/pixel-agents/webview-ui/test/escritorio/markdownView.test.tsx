// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MarkdownView } from '../../src/escritorio/chat/MarkdownView.js';
import { ThinkingBlock } from '../../src/escritorio/chat/ThinkingBlock.js';

describe('MarkdownView', () => {
  afterEach(() => {
    cleanup();
    delete (navigator as { clipboard?: unknown }).clipboard;
  });

  it('renders headings, lists and GFM tables', () => {
    const md = [
      '# Título',
      '',
      '- um',
      '- dois',
      '',
      '1. primeiro',
      '',
      '| Arquivo | Linhas |',
      '| --- | --- |',
      '| a.ts | 10 |',
      '',
      '- [x] feito',
      '- [ ] por fazer',
      '',
      'Texto ~~riscado~~ com `npm test` no meio.',
    ].join('\n');
    const { container } = render(<MarkdownView text={md} />);

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Título');
    expect([...container.querySelectorAll('ul > li')].map((li) => li.textContent?.trim())).toEqual([
      'um',
      'dois',
      'feito',
      'por fazer',
    ]);
    expect(container.querySelector('ol > li')?.textContent).toBe('primeiro');
    expect([...container.querySelectorAll('table th')].map((th) => th.textContent)).toEqual(['Arquivo', 'Linhas']);
    expect([...container.querySelectorAll('table td')].map((td) => td.textContent)).toEqual(['a.ts', '10']);
    const boxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => b.checked)).toEqual([true, false]);
    expect(container.querySelector('del')?.textContent).toBe('riscado');
    const inline = container.querySelector('p code');
    expect(inline?.textContent).toBe('npm test');
    expect(inline?.closest('pre')).toBeNull();
  });

  it('highlights fenced code and copies the raw code', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const code = 'const total: number = 1;\nconsole.log("<b>oi</b>", total);';
    const { container } = render(<MarkdownView text={['Veja:', '', '```ts', code, '```'].join('\n')} />);

    const block = container.querySelector('pre code');
    expect(block?.classList.contains('hljs')).toBe(true);
    expect(block?.classList.contains('language-ts')).toBe(true);
    expect([...container.querySelectorAll('pre .hljs-keyword')].map((k) => k.textContent)).toContain('const');
    expect(block?.textContent?.trimEnd()).toBe(code);

    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(code));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copiado' })).toBeTruthy());
  });

  it('renders raw HTML as text', () => {
    const html = '<script>alert(1)</script><b>x</b>';
    const { container } = render(<MarkdownView text={html} />);
    expect(container.textContent).toContain(html);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('b')).toBeNull();

    // Também no meio de um parágrafo.
    cleanup();
    const inline = render(<MarkdownView text={'antes <img src=x onerror="alert(1)"> <b>negrito</b> depois'} />);
    expect(inline.container.querySelector('img')).toBeNull();
    expect(inline.container.querySelector('b')).toBeNull();
    expect(inline.container.textContent).toContain('<b>negrito</b>');
  });

  it('opens links outside the app and never loads images', () => {
    const { container } = render(
      <MarkdownView text={'[docs](https://example.com/docs) [mal](javascript:alert(1)) ![logo](https://example.com/x.png)'} />,
    );
    const links = [...container.querySelectorAll('a')];
    const docs = links.find((a) => a.textContent === 'docs')!;
    expect(docs.getAttribute('href')).toBe('https://example.com/docs');
    expect(docs.getAttribute('target')).toBe('_blank');
    expect(docs.getAttribute('rel')).toBe('noreferrer noopener');
    expect(links.find((a) => a.textContent === 'mal')?.getAttribute('href') ?? '').not.toContain('javascript');
    expect(container.querySelector('img')).toBeNull();
    expect(links.find((a) => a.textContent === 'logo')?.getAttribute('href')).toBe('https://example.com/x.png');
  });
});

describe('ThinkingBlock', () => {
  afterEach(() => cleanup());

  it('thinking is collapsed and hidden when empty', () => {
    const { container } = render(<ThinkingBlock text="Primeiro, ler o **README**." />);
    const toggle = screen.getByRole('button', { name: /Raciocínio/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).not.toContain('README');

    act(() => {
      fireEvent.click(toggle);
    });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('strong')?.textContent).toBe('README');

    cleanup();
    expect(render(<ThinkingBlock text="" />).container.innerHTML).toBe('');
    cleanup();
    expect(render(<ThinkingBlock text={'  \n '} />).container.innerHTML).toBe('');
  });
});
