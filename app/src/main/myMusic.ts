import * as fs from 'node:fs';
import * as path from 'node:path';

import { writeJsonAtomic } from './rooms.js';

/**
 * "Minhas músicas": a pasta de áudio que o usuário escolheu (as faixas são dele; o app não baixa nem inclui música
 * de ninguém). Só os arquivos de áudio direto na pasta, sem subpastas. A página nunca manda caminho: pede uma faixa
 * pelo número dela na última listagem (`escritorio-music://track/<n>`), e o arquivo é conferido de novo na entrega.
 */

export const MUSIC_SCHEME = 'escritorio-music';
export const MAX_TRACKS = 500;
const MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
};
export const MUSIC_EXTENSIONS = Object.keys(MIME);
const FOLDER_GONE = 'A pasta escolhida não foi encontrada.';

export interface MusicTrack {
  id: number;
  title: string;
}
export interface MusicLibrary {
  folder: string | null;
  tracks: MusicTrack[];
  /** A pasta escolhida não pôde ser lida. */
  error: string | null;
}

const isAudio = (name: string) => MUSIC_EXTENSIONS.includes(path.extname(name).toLowerCase());

export function mimeFor(file: string): string {
  return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/** O número da faixa em `escritorio-music://track/<n>`; null para qualquer outra coisa. */
export function trackIdFromUrl(url: string): number | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${MUSIC_SCHEME}:` || parsed.hostname !== 'track') return null;
  const m = /^\/(\d{1,6})$/.exec(parsed.pathname);
  return m ? Number(m[1]) : null;
}

export class MyMusic {
  private readonly settingsFile: string;
  private folder: string | null;
  /** Os arquivos da última listagem, na ordem dos números das faixas. */
  private files: string[] = [];

  constructor(opts: { settingsFile: string }) {
    this.settingsFile = opts.settingsFile;
    this.folder = readFolder(opts.settingsFile);
  }

  /** Lista de novo a pasta (o usuário pode ter colocado ou tirado arquivos). */
  library(): MusicLibrary {
    if (this.folder === null) {
      this.files = [];
      return { folder: null, tracks: [], error: null };
    }
    let names: string[];
    try {
      names = fs
        .readdirSync(this.folder, { withFileTypes: true })
        .filter((entry) => entry.isFile() && isAudio(entry.name))
        .map((entry) => entry.name);
    } catch {
      this.files = [];
      return { folder: this.folder, tracks: [], error: FOLDER_GONE };
    }
    names.sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }));
    const folder = this.folder;
    this.files = names.slice(0, MAX_TRACKS).map((name) => path.join(folder, name));
    return {
      folder,
      tracks: this.files.map((file, id) => ({ id, title: path.basename(file, path.extname(file)) })),
      error: null,
    };
  }

  /** Troca a pasta (caminho absoluto de uma pasta que existe), grava a escolha e devolve a listagem nova. */
  setFolder(folder: string): MusicLibrary {
    if (!path.isAbsolute(folder) || !isDirectory(folder)) throw new Error('Escolha uma pasta que exista no PC.');
    this.folder = path.resolve(folder);
    writeJsonAtomic(this.settingsFile, { folder: this.folder });
    return this.library();
  }

  /** O arquivo da faixa `id` da última listagem, se ainda é um arquivo de áudio direto na pasta escolhida. */
  fileFor(id: number): string | null {
    if (!Number.isInteger(id) || id < 0 || id >= this.files.length || this.folder === null) return null;
    const file = this.files[id]!;
    if (path.dirname(file) !== this.folder || !isAudio(file)) return null;
    try {
      return fs.lstatSync(file).isFile() ? file : null; // lstat: um atalho/link posto depois da listagem não passa
    } catch {
      return null;
    }
  }
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function readFolder(settingsFile: string): string | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(settingsFile, 'utf-8'));
    const folder = (parsed as { folder?: unknown } | null)?.folder;
    return typeof folder === 'string' && path.isAbsolute(folder) ? path.resolve(folder) : null;
  } catch {
    return null;
  }
}
