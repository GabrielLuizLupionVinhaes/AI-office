// escritorio-ia: arquivo novo. A estação "Minhas músicas" do rádio: toca, em ordem aleatória, os arquivos de áudio
// de uma pasta do PC escolhida pelo usuário (as faixas são dele; o app não inclui música de ninguém). O rádio
// sintetizado (musicEngine) fica pausado enquanto ela toca; o volume é o mesmo do rádio.
import { useSyncExternalStore } from 'react';

import { officeRadio } from '../music/musicEngine.js';
import type { EscritorioApi, MusicLibrary, MusicTrack } from './api.js';

/** O pedaço de `HTMLAudioElement` que a estação usa (os testes passam um falso). */
export interface AudioLike {
  src: string;
  volume: number;
  currentTime: number;
  duration: number;
  paused: boolean;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: string, fn: () => void): void;
}

export interface MyMusicDeps {
  /** `window.escritorio.music`; undefined fora do app. */
  api: () => EscritorioApi['music'] | undefined;
  createAudio: () => AudioLike;
  random: () => number;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** O volume do rádio (0-1, a posição do controle). */
  volume: () => number;
  onVolume: (fn: (v: number) => void) => () => void;
  /** Pausa o rádio sintetizado; diz se ele estava tocando. */
  pauseRadio: () => boolean;
  /** O player foi escondido (pelas configurações do rádio ou do escritório): nada pode ficar tocando. */
  onRadioHidden: (fn: () => void) => () => void;
}

export interface MyMusicState {
  /** A estação está escolhida (fica lembrada entre aberturas do app). */
  active: boolean;
  playing: boolean;
  /** A pasta e as faixas; null antes da primeira leitura. */
  library: MusicLibrary | null;
  current: MusicTrack | null;
  /** 0-1 da faixa atual. */
  progress: number;
  /** O que impede de tocar, em pt-BR. */
  error: string | null;
}

const STORAGE_KEY = 'escritorio.myMusic.active';
export const NO_TRACKS = 'Escolha uma pasta com músicas nas configurações do rádio.';
export const NONE_PLAYABLE = 'Não foi possível tocar as faixas desta pasta.';
const trackUrl = (id: number) => `escritorio-music://track/${id}`;

export function createMyMusic(deps: MyMusicDeps) {
  let state: MyMusicState = {
    active: deps.storage?.getItem(STORAGE_KEY) === '1',
    playing: false,
    library: null,
    current: null,
    progress: 0,
    error: null,
  };
  const listeners = new Set<() => void>();
  let audio: AudioLike | null = null;
  /** A ordem aleatória das faixas e a posição nela: todas tocam uma vez antes de repetir. */
  let order: number[] = [];
  let pos = -1;
  /** Falhas seguidas ao tocar (uma volta inteira sem tocar nada para tudo). */
  let failures = 0;

  const set = (patch: Partial<MyMusicState>) => {
    state = { ...state, ...patch };
    for (const fn of [...listeners]) fn();
  };
  const tracks = () => state.library?.tracks ?? [];
  const gain = (v: number) => v * v; // a mesma curva do rádio sintetizado

  function shuffle(): void {
    order = tracks().map((t) => t.id);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(deps.random() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    pos = -1;
  }

  function ensureAudio(): AudioLike {
    if (audio) return audio;
    const a = deps.createAudio();
    a.volume = gain(deps.volume());
    deps.onVolume((v) => {
      a.volume = gain(v);
    });
    a.addEventListener('ended', () => {
      if (state.playing) next();
    });
    a.addEventListener('error', () => {
      if (state.playing) failed();
    });
    a.addEventListener('timeupdate', () => {
      const d = a.duration;
      set({ progress: Number.isFinite(d) && d > 0 ? Math.min(1, a.currentTime / d) : 0 });
    });
    audio = a;
    return a;
  }

  /** Toca a faixa da posição atual da ordem. */
  function playCurrent(): void {
    const id = order[pos];
    const track = tracks().find((t) => t.id === id) ?? null;
    if (!track) return;
    const a = ensureAudio();
    a.src = trackUrl(track.id);
    set({ current: track, progress: 0, playing: true, error: null });
    a.play().then(
      () => {
        failures = 0;
      },
      () => {
        if (state.playing && a.src === trackUrl(track.id)) failed();
      },
    );
  }

  function failed(): void {
    failures++;
    if (failures >= Math.max(1, tracks().length)) {
      failures = 0;
      audio?.pause();
      set({ playing: false, error: NONE_PLAYABLE });
      return;
    }
    next();
  }

  function next(): void {
    if (tracks().length === 0) return;
    if (order.length !== tracks().length) shuffle();
    pos++;
    if (pos >= order.length) {
      shuffle();
      pos = 0;
    }
    if (state.playing) playCurrent();
    else {
      const id = order[pos];
      set({ current: tracks().find((t) => t.id === id) ?? null, progress: 0 });
    }
  }

  async function refresh(): Promise<MusicLibrary | null> {
    const api = deps.api();
    if (!api) return null;
    try {
      const library = await api.get();
      set({ library, error: library.error });
      return library;
    } catch (e) {
      set({ error: e instanceof Error && e.message ? e.message : 'Não foi possível ler a pasta de músicas.' });
      return null;
    }
  }

  async function play(): Promise<void> {
    if (!state.library) await refresh();
    if (tracks().length === 0) {
      set({ playing: false, error: state.library?.error ?? NO_TRACKS });
      return;
    }
    deps.pauseRadio();
    if (order.length !== tracks().length) shuffle();
    if (pos < 0 || pos >= order.length) pos = 0;
    set({ playing: true });
    if (audio && audio.src === trackUrl(order[pos]!) && audio.paused) {
      const a = audio;
      const src = a.src;
      set({ error: null });
      // Um Pausa antes de a faixa começar rejeita este play (AbortError): não é falha da faixa.
      void a.play().catch(() => {
        if (state.playing && a.src === src) failed();
      });
    } else playCurrent();
  }

  function pause(): void {
    audio?.pause();
    set({ playing: false });
  }

  // Esconder o player (por qualquer caminho) pausa a estação.
  deps.onRadioHidden(() => {
    if (state.playing) pause();
  });
  // A estação escolhida na abertura anterior já lê a pasta (o player mostra o que tem nela).
  if (state.active && deps.api()) void refresh();

  return {
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getState: (): MyMusicState => state,
    refresh,
    /** Escolhe a estação; se o rádio sintetizado tocava, a estação continua tocando no lugar dele. */
    async activate(): Promise<void> {
      deps.storage?.setItem(STORAGE_KEY, '1');
      const radioWasPlaying = deps.pauseRadio();
      set({ active: true });
      await refresh();
      if (!state.active) return; // um clima foi escolhido enquanto a pasta era lida
      if (radioWasPlaying) await play();
    },
    /** Sai da estação (pausa); devolve se ela estava tocando, para o rádio continuar no lugar dela. */
    deactivate(): boolean {
      const was = state.playing;
      pause();
      deps.storage?.setItem(STORAGE_KEY, '0');
      set({ active: false });
      return was;
    },
    async toggle(): Promise<void> {
      if (state.playing) pause();
      else await play();
    },
    next,
    pause,
    /** O seletor de pastas do Windows; com uma pasta nova, a ordem recomeça com as faixas dela. */
    async chooseFolder(): Promise<void> {
      const api = deps.api();
      if (!api) return;
      try {
        const library = await api.chooseFolder();
        const changed = library.folder !== state.library?.folder;
        set({ library, error: library.error });
        if (changed) {
          shuffle();
          if (state.playing) {
            if (library.tracks.length === 0) pause();
            else {
              pos = 0;
              playCurrent();
            }
          }
        }
      } catch (e) {
        set({ error: e instanceof Error && e.message ? e.message : 'Não foi possível escolher a pasta.' });
      }
    },
  };
}

export type MyMusic = ReturnType<typeof createMyMusic>;

/** A estação do app (uma só para a página). */
export const myMusic: MyMusic = createMyMusic({
  api: () => (typeof window !== 'undefined' ? window.escritorio?.music : undefined),
  createAudio: () => new Audio(),
  random: Math.random,
  storage: typeof localStorage !== 'undefined' ? localStorage : null,
  volume: () => officeRadio.getState().volume,
  onVolume: (fn) => officeRadio.subscribe(() => fn(officeRadio.getState().volume)),
  pauseRadio: () => officeRadio.pause(),
  onRadioHidden: (fn) => {
    let hidden = officeRadio.getState().hidden;
    return officeRadio.subscribe(() => {
      const now = officeRadio.getState().hidden;
      if (now && !hidden) fn();
      hidden = now;
    });
  },
});

export function useMyMusic(): MyMusicState {
  return useSyncExternalStore(myMusic.subscribe, myMusic.getState);
}

/** Um clima do rádio sintetizado: sai de "Minhas músicas" e, se ela tocava, o rádio continua tocando. */
export function leaveForMood(apply: () => void): void {
  const wasPlaying = myMusic.getState().active ? myMusic.deactivate() : false;
  apply();
  if (wasPlaying && !officeRadio.getState().playing) void officeRadio.toggle();
}
