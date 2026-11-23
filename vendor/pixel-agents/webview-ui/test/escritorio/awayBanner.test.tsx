// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EscritorioApi } from '../../src/escritorio/api.js';
import { AwayBanner } from '../../src/escritorio/AwayBanner.js';

const TEXT = 'Enquanto você estava fora: 2 terminaram, 1 esperam você.';

function fakeApi(first: string | null) {
  const listeners = new Set<(text: string | null) => void>();
  const away = {
    get: vi.fn(async () => first),
    dismiss: vi.fn(),
    onChange: (fn: (text: string | null) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return {
    api: { away } as unknown as EscritorioApi,
    away,
    push: (text: string | null) => {
      for (const fn of listeners) fn(text);
    },
  };
}

describe('AwayBanner', () => {
  afterEach(() => {
    cleanup();
    delete window.escritorio;
  });

  it('shows the away summary at the top of the office until dismissed', async () => {
    const fake = fakeApi(TEXT);
    window.escritorio = fake.api;
    render(<AwayBanner />);
    expect((await screen.findByRole('status')).textContent).toContain(TEXT);

    fireEvent.click(screen.getByTitle('Dispensar'));
    expect(screen.queryByRole('status')).toBeNull();
    expect(fake.away.dismiss).toHaveBeenCalledTimes(1);
  });

  it('shows a summary computed after the page loaded', async () => {
    const fake = fakeApi(null);
    window.escritorio = fake.api;
    render(<AwayBanner />);
    await waitFor(() => expect(fake.away.get).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();

    act(() => fake.push(TEXT));
    expect(screen.getByRole('status').textContent).toContain(TEXT);
  });

  it('renders nothing outside the app', () => {
    const { container } = render(<AwayBanner />);
    expect(container.innerHTML).toBe('');
  });
});
