import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { Directory } from '../../../vendor/pixel-agents/core/src/messages.js';

/** Uma sala: uma pasta de um servidor. No escritório ela é o Directory `room://<roomId>`. */
export interface Room { roomId: string; hostAlias: string; path: string; name: string }

const ROOM_PATH_PREFIX = 'room://';

/** O caminho da sala no escritório (`Directory.path`). */
export function roomPath(roomId: string): string {
  return `${ROOM_PATH_PREFIX}${roomId}`;
}

/** O `roomId` de um `room://<id>`, ou null para qualquer outro caminho. */
export function roomIdFromPath(directoryPath: string): string | null {
  if (!directoryPath.startsWith(ROOM_PATH_PREFIX)) return null;
  const id = directoryPath.slice(ROOM_PATH_PREFIX.length);
  return id === '' ? null : id;
}

/** A pasta do servidor (POSIX) sem barras no fim, para comparar `/srv/api/` com `/srv/api`. */
export function normalizeRemotePath(p: string): string {
  const trimmed = p.trim();
  const stripped = trimmed.replace(/\/+$/, '');
  return stripped === '' && trimmed.startsWith('/') ? '/' : stripped;
}

/** O último segmento da pasta (nome padrão de uma sala). */
export function lastSegment(p: string): string {
  const normalized = normalizeRemotePath(p);
  return normalized.split('/').filter((part) => part !== '').at(-1) ?? normalized;
}

/** As salas do app, em `rooms.json` (`%APPDATA%\escritorio-ia`). */
export class RoomStore {
  private readonly file: string;
  private rooms: Room[];

  constructor(file: string) {
    this.file = file;
    this.rooms = readRooms(file);
  }

  list(): Room[] {
    return this.rooms.map((room) => ({ ...room }));
  }

  get(roomId: string): Room | undefined {
    const room = this.rooms.find((r) => r.roomId === roomId);
    return room ? { ...room } : undefined;
  }

  /** Cria a sala (uma por pasta de cada servidor) e grava. O nome vazio vira o último segmento da pasta. */
  add(input: { hostAlias: string; path: string; name: string }): Room {
    const hostAlias = input.hostAlias.trim();
    const roomPathOnHost = normalizeRemotePath(input.path);
    if (hostAlias === '' || roomPathOnHost === '') throw new Error('Escolha o servidor e a pasta da sala.');
    if (this.findByHostPath(hostAlias, roomPathOnHost)) {
      throw new Error(`Já existe uma sala para ${roomPathOnHost} em ${hostAlias}.`);
    }
    const room: Room = {
      roomId: randomUUID(),
      hostAlias,
      path: roomPathOnHost,
      name: input.name.trim() || lastSegment(roomPathOnHost),
    };
    this.save([...this.rooms, room]);
    return { ...room };
  }

  remove(roomId: string): void {
    if (!this.rooms.some((r) => r.roomId === roomId)) return;
    this.save(this.rooms.filter((r) => r.roomId !== roomId));
  }

  findByHostPath(hostAlias: string, p: string): Room | undefined {
    const wanted = normalizeRemotePath(p);
    const room = this.rooms.find((r) => r.hostAlias === hostAlias && r.path === wanted);
    return room ? { ...room } : undefined;
  }

  /** As salas como Directories do escritório (Global Constraints: salas). */
  toDirectories(): Directory[] {
    return this.rooms.map((room) => ({ name: room.name, path: roomPath(room.roomId), source: 'host' as const }));
  }

  /** Grava primeiro e só então troca a lista: um erro de disco não deixa a memória diferente do arquivo. */
  private save(next: Room[]): void {
    writeJsonAtomic(this.file, { rooms: next });
    this.rooms = next;
  }
}

function readRooms(file: string): Room[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return []; // ausente ou ilegível: começa vazio
  }
  const list = (parsed as { rooms?: unknown } | null)?.rooms;
  if (!Array.isArray(list)) return [];
  return list.filter(isRoom).map((room) => ({
    roomId: room.roomId, hostAlias: room.hostAlias, path: room.path, name: room.name,
  }));
}

function isRoom(value: unknown): value is Room {
  const r = value as Partial<Room> | null;
  return !!r && typeof r.roomId === 'string' && r.roomId !== '' && typeof r.hostAlias === 'string'
    && typeof r.path === 'string' && typeof r.name === 'string';
}

/** Grava JSON por arquivo temporário + rename, criando a pasta se faltar. */
export function writeJsonAtomic(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf-8');
  fs.renameSync(tmp, file);
}
