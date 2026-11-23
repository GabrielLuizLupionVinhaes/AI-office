// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import type { MusicLibrary } from '../../src/escritorio/api.js';
import { createMyMusic, type AudioLike, type MyMusicDeps } from '../../src/escritorio/myMusic.js';

class FakeAudio implements AudioLike {
  src = '';
  volume = 1;
  currentTime = 0;
  duration = 100;
  paused = true;
  playFails = false;
  private listeners = new Map<string, Array<() => void>>();
  play(): Promise<void> {
    if (this.playFails) return Promise.reject(new Error('não toca'));
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  addEventListener(type: string, fn: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  fire(type: string): void {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }
}

const lib = (n: number, folder = 'C:\\Músicas'): MusicLibrary => ({
  folder,
  tracks: Array.from({ length: n }, (_, id) => ({ id, title: `Faixa ${id}` })),
  error: null,
});

function setup(opts: { library?: MusicLibrary; radioPlaying?: boolean; stored?: string | null } = {}) {
  const audio = new FakeAudio();
  let library = opts.library ?? lib(3);
  let volume = 0.5;
  const volumeFns = new Set<(v: number) => void>();
  const store = new Map<string, string>();
  if (opts.stored) store.set('escritorio.myMusic.active', opts.stored);
  let radioPlaying = opts.radioPlaying ?? false;
  const hiddenFns = new Set<() => void>();
  const api = {
    get: vi.fn(async () => library),
    chooseFolder: vi.fn(async () => {
      library = lib(2, 'D:\\Trilhas');
      return library;
    }),
  };
  const deps: MyMusicDeps = {
    api: () => api,
    createAudio: () => audio,
    random: () => 0.42,
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
    volume: () => volume,
    onVolume: (fn) => {
      volumeFns.add(fn);
      return () => volumeFns.delete(fn);
    },
    pauseRadio: () => {
      const was = radioPlaying;
      radioPlaying = false;
      return was;
    },
    onRadioHidden: (fn) => {
      hiddenFns.add(fn);
      return () => hiddenFns.delete(fn);
    },
  };
  const music = createMyMusic(deps);
  return {
    music, audio, api, store, deps,
    radioPlaying: () => radioPlaying,
    setVolume(v: number) {
      volume = v;
      for (const fn of volumeFns) fn(v);
    },
    hidePlayer() {
      for (const fn of hiddenFns) fn();
    },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const playedId = (audio: FakeAudio) => Number(/^escritorio-music:\/\/track\/(\d+)$/.exec(audio.src)?.[1]);

describe('Minhas músicas', () => {
  it('choosing the station loads the folder and remembers the choice, without playing by itself', async () => {
    const t = setup();
    await t.music.activate();
    expect(t.music.getState()).toMatchObject({ active: true, playing: false, library: lib(3) });
    expect(t.store.get('escritorio.myMusic.active')).toBe('1');
    expect(t.audio.src).toBe('');
  });

  it('takes over from the synth radio when it was playing', async () => {
    const t = setup({ radioPlaying: true });
    await t.music.activate();
    expect(t.radioPlaying()).toBe(false);
    expect(t.music.getState().playing).toBe(true);
    expect(t.audio.paused).toBe(false);
    expect(t.audio.src).toMatch(/^escritorio-music:\/\/track\/\d+$/);
    expect(t.music.getState().current?.title).toBe(`Faixa ${playedId(t.audio)}`);
  });

  it('plays every track once (shuffled) before repeating, on Next and when a track ends', async () => {
    const t = setup({ library: lib(4) });
    await t.music.activate();
    await t.music.toggle();
    const seen = [playedId(t.audio)];
    t.music.next();
    await flush();
    seen.push(playedId(t.audio));
    t.audio.fire('ended');
    await flush();
    seen.push(playedId(t.audio));
    t.music.next();
    await flush();
    seen.push(playedId(t.audio));
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
    expect(t.music.getState().playing).toBe(true);
  });

  it('pauses and resumes, and follows the radio volume', async () => {
    const t = setup();
    await t.music.activate();
    await t.music.toggle();
    expect(t.audio.volume).toBeCloseTo(0.25); // the same curve as the slider position squared
    t.setVolume(1);
    expect(t.audio.volume).toBe(1);
    await t.music.toggle();
    expect(t.audio.paused).toBe(true);
    expect(t.music.getState().playing).toBe(false);
    t.audio.currentTime = 25;
    t.audio.fire('timeupdate');
    expect(t.music.getState().progress).toBeCloseTo(0.25);
  });

  it('an empty folder (or none) does not play and says what to do', async () => {
    const t = setup({ library: { folder: null, tracks: [], error: null } });
    await t.music.activate();
    await t.music.toggle();
    expect(t.music.getState().playing).toBe(false);
    expect(t.music.getState().error).toBe('Escolha uma pasta com músicas nas configurações do rádio.');
  });

  it('choosing another folder starts over with its tracks', async () => {
    const t = setup();
    await t.music.activate();
    await t.music.toggle();
    await t.music.chooseFolder();
    expect(t.music.getState().library?.folder).toBe('D:\\Trilhas');
    expect([0, 1]).toContain(playedId(t.audio));
    expect(t.music.getState().playing).toBe(true);
  });

  it('skips a track that cannot be played, and stops when none can', async () => {
    const t = setup({ library: lib(2) });
    await t.music.activate();
    t.audio.playFails = true;
    await t.music.toggle();
    await flush();
    await flush();
    expect(t.music.getState().playing).toBe(false);
    expect(t.music.getState().error).toBe('Não foi possível tocar as faixas desta pasta.');
  });

  it('leaving the station pauses it and forgets the choice', async () => {
    const t = setup({ stored: '1' });
    expect(t.music.getState().active).toBe(true); // chosen on the previous run
    await t.music.toggle();
    expect(t.music.getState().playing).toBe(true);
    const wasPlaying = t.music.deactivate();
    expect(wasPlaying).toBe(true);
    expect(t.audio.paused).toBe(true);
    expect(t.music.getState()).toMatchObject({ active: false, playing: false });
    expect(t.store.get('escritorio.myMusic.active')).toBe('0');
  });

  it('hiding the player (from anywhere) pauses the station', async () => {
    const t = setup();
    await t.music.activate();
    await t.music.toggle();
    expect(t.music.getState().playing).toBe(true);
    t.hidePlayer();
    expect(t.music.getState().playing).toBe(false);
    expect(t.audio.paused).toBe(true);
  });

  it('a station chosen on the previous run reads its folder right away', async () => {
    const t = setup({ stored: '1' });
    expect(t.api.get).toHaveBeenCalledTimes(1);
    await flush();
    expect(t.music.getState().library).toEqual(lib(3));
    expect(t.music.getState().playing).toBe(false); // nothing plays by itself
  });

  it('leaving the station while its folder is still loading does not start it afterwards', async () => {
    const t = setup({ radioPlaying: true });
    const activating = t.music.activate();
    t.music.deactivate(); // a synth mood clicked before music:get answered
    await activating;
    expect(t.music.getState()).toMatchObject({ active: false, playing: false });
    expect(t.audio.src).toBe('');
  });

  it('pausing right after resuming does not skip the track', async () => {
    const t = setup();
    await t.music.activate();
    await t.music.toggle();
    const first = t.audio.src;
    const current = t.music.getState().current;
    await t.music.toggle(); // pause
    let reject: (e: Error) => void = () => {};
    t.audio.play = () => new Promise<void>((_, r) => { reject = r; });
    await t.music.toggle(); // resume (play pending)
    await t.music.toggle(); // pause again: the pending play is aborted
    reject(new Error('AbortError'));
    await flush();
    expect(t.audio.src).toBe(first);
    expect(t.music.getState().current).toEqual(current); // the same track waits for Play
    expect(t.music.getState().error).toBeNull();
  });

  it('outside the app there is no library to load', async () => {
    const t = setup();
    const music = createMyMusic({ ...t.deps, api: () => undefined });
    expect(await music.refresh()).toBeNull();
  });
});
