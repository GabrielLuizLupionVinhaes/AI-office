// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EscritorioApi, MusicLibrary } from '../../src/escritorio/api.js';
import { myMusic } from '../../src/escritorio/myMusic.js';
import { RadioSettingsPanel } from '../../src/music/RadioSettingsPanel.js';

const library: MusicLibrary = {
  folder: 'C:\\Users\\Ana\\Music\\Trilhas',
  tracks: [
    { id: 0, title: 'Abertura' },
    { id: 1, title: 'Chefão' },
  ],
  error: null,
};

function inApp(lib: MusicLibrary = library) {
  const music = { get: vi.fn(async () => lib), chooseFolder: vi.fn(async () => lib) };
  window.escritorio = { music } as unknown as EscritorioApi;
  return music;
}

afterEach(() => {
  myMusic.deactivate();
  cleanup();
  delete window.escritorio;
  localStorage.clear();
});

describe('RadioSettingsPanel: Minhas músicas', () => {
  it('offers the station in the app; choosing it shows the folder, the track count and the folder button', async () => {
    const music = inApp();
    render(<RadioSettingsPanel mood="auto" code="TOWN-5-8F3A21C0" />);
    fireEvent.click(screen.getByRole('button', { name: 'Minhas músicas' }));
    await waitFor(() => expect(screen.getByText('2 faixas')).toBeTruthy());
    expect(screen.getByText(library.folder!)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Minhas músicas' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Auto' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByText('Song code')).toBeNull(); // the code is about the synth tunes

    fireEvent.click(screen.getByRole('button', { name: 'Escolher pasta…' }));
    await waitFor(() => expect(music.chooseFolder).toHaveBeenCalledTimes(1));
  });

  it('says what to do with no folder or an empty one', async () => {
    inApp({ folder: null, tracks: [], error: null });
    render(<RadioSettingsPanel mood="auto" code="TOWN-5-8F3A21C0" />);
    fireEvent.click(screen.getByRole('button', { name: 'Minhas músicas' }));
    await waitFor(() => expect(screen.getByText('Nenhuma pasta escolhida')).toBeTruthy());
    expect(screen.getByText('Coloque suas músicas numa pasta do PC e escolha-a aqui.')).toBeTruthy();
    cleanup();

    inApp({ folder: 'C:\\Vazia', tracks: [], error: null });
    await myMusic.refresh();
    render(<RadioSettingsPanel mood="auto" code="TOWN-5-8F3A21C0" />);
    await waitFor(() =>
      expect(screen.getByText('Nenhum arquivo de áudio nesta pasta (mp3, ogg, wav, m4a, flac).')).toBeTruthy(),
    );
  });

  it('choosing a synth mood leaves the station', async () => {
    inApp();
    render(<RadioSettingsPanel mood="auto" code="TOWN-5-8F3A21C0" />);
    fireEvent.click(screen.getByRole('button', { name: 'Minhas músicas' }));
    await waitFor(() => expect(myMusic.getState().active).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Aventura' }));
    expect(myMusic.getState().active).toBe(false);
  });

  it('outside the app there is no station', () => {
    render(<RadioSettingsPanel mood="auto" code="TOWN-5-8F3A21C0" />);
    expect(screen.queryByRole('button', { name: 'Minhas músicas' })).toBeNull();
  });
});
