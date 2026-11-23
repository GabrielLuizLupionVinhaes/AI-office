import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MAX_TRACKS, mimeFor, MyMusic, trackIdFromUrl } from '../src/main/myMusic.js';

describe('MyMusic (a pasta de músicas do usuário)', () => {
  let tmp: string;
  let settingsFile: string;
  let folder: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-music-'));
    settingsFile = path.join(tmp, 'appdata', 'music.json');
    folder = path.join(tmp, 'Músicas do jogo');
    fs.mkdirSync(folder);
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const touch = (name: string, dir = folder) => fs.writeFileSync(path.join(dir, name), 'x');

  it('starts with no folder', () => {
    expect(new MyMusic({ settingsFile }).library()).toEqual({ folder: null, tracks: [], error: null });
  });

  it('lists the audio files of the chosen folder, sorted, titled by the file name, and remembers the folder', () => {
    for (const name of ['b - Tema da Fase.MP3', 'a.ogg', 'c.wav', 'd.m4a', 'e.flac', 'notas.txt', 'capa.jpg']) touch(name);
    fs.mkdirSync(path.join(folder, 'sub'));
    touch('escondida.mp3', path.join(folder, 'sub')); // subfolders are not read
    const music = new MyMusic({ settingsFile });
    const lib = music.setFolder(folder);
    expect(lib.folder).toBe(folder);
    expect(lib.error).toBeNull();
    expect(lib.tracks).toEqual([
      { id: 0, title: 'a' },
      { id: 1, title: 'b - Tema da Fase' },
      { id: 2, title: 'c' },
      { id: 3, title: 'd' },
      { id: 4, title: 'e' },
    ]);
    expect(JSON.parse(fs.readFileSync(settingsFile, 'utf-8'))).toEqual({ folder });
    expect(new MyMusic({ settingsFile }).library().tracks).toHaveLength(5); // a new run reads the saved folder
  });

  it('gives the file of a track only by its id, and only while it is still a listed audio file of the folder', () => {
    touch('a.mp3');
    touch('b.ogg');
    const music = new MyMusic({ settingsFile });
    music.setFolder(folder);
    expect(music.fileFor(1)).toBe(path.join(folder, 'b.ogg'));
    for (const bad of [-1, 2, 1.5, Number.NaN]) expect(music.fileFor(bad), String(bad)).toBeNull();
    fs.rmSync(path.join(folder, 'b.ogg'));
    expect(music.fileFor(1)).toBeNull(); // deleted after the listing
  });

  it('caps the listing at the maximum number of tracks', () => {
    for (let i = 0; i < MAX_TRACKS + 5; i++) touch(`${String(i).padStart(4, '0')}.mp3`);
    const music = new MyMusic({ settingsFile });
    expect(music.setFolder(folder).tracks).toHaveLength(MAX_TRACKS);
  });

  it('reports a folder that disappeared instead of failing', () => {
    const music = new MyMusic({ settingsFile });
    music.setFolder(folder);
    fs.rmSync(folder, { recursive: true });
    const lib = music.library();
    expect(lib.tracks).toEqual([]);
    expect(lib.error).toBe('A pasta escolhida não foi encontrada.');
    expect(music.fileFor(0)).toBeNull();
  });

  it('ignores a broken or foreign settings file', () => {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    for (const content of ['{', '[]', '{"folder": 42}', '{"folder": "relativa/pasta"}']) {
      fs.writeFileSync(settingsFile, content);
      expect(new MyMusic({ settingsFile }).library().folder, content).toBeNull();
    }
  });

  it('refuses a folder that is not an absolute path to a directory', () => {
    touch('a.mp3');
    const music = new MyMusic({ settingsFile });
    expect(() => music.setFolder('relativa')).toThrow(/pasta/);
    expect(() => music.setFolder(path.join(folder, 'a.mp3'))).toThrow(/pasta/);
    expect(music.library().folder).toBeNull();
  });
});

describe('trackIdFromUrl / mimeFor', () => {
  it('reads only escritorio-music://track/<n>', () => {
    expect(trackIdFromUrl('escritorio-music://track/0')).toBe(0);
    expect(trackIdFromUrl('escritorio-music://track/12')).toBe(12);
    for (const bad of [
      'escritorio-music://track/-1',
      'escritorio-music://track/1.5',
      'escritorio-music://track/..%2Fsegredo',
      'escritorio-music://track/C:%5Cwindows',
      'escritorio-music://outra/1',
      'escritorio-music://track/',
      'file:///C:/x.mp3',
      'http://127.0.0.1/track/1',
      'nem-url',
    ]) {
      expect(trackIdFromUrl(bad), bad).toBeNull();
    }
  });

  it('names the audio types', () => {
    expect(mimeFor('a.MP3')).toBe('audio/mpeg');
    expect(mimeFor('a.ogg')).toBe('audio/ogg');
    expect(mimeFor('a.wav')).toBe('audio/wav');
    expect(mimeFor('a.m4a')).toBe('audio/mp4');
    expect(mimeFor('a.flac')).toBe('audio/flac');
  });
});
