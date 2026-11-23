import fs from 'node:fs/promises';
import path from 'node:path';
import type { DirListing } from '@escritorio-ia/protocol';
import { ServiceError } from './errors.js';

const MAX_DIRS = 500;

/** Pasta pai, ou `null` na raiz. */
export function parentPath(p: string, pathApi: Pick<typeof path, 'dirname'> = path): string | null {
  const parent = pathApi.dirname(p);
  return parent === p ? null : parent;
}

export async function listDirs(dirPath: string): Promise<DirListing> {
  if (!path.isAbsolute(dirPath)) throw new ServiceError('bad_request', 'O caminho precisa ser absoluto.');
  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch {
    throw new ServiceError('not_found', 'Pasta não encontrada.');
  }
  const dirs = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_DIRS)
    .map((name) => ({ name, path: path.join(dirPath, name) }));
  return { path: dirPath, parent: parentPath(dirPath), dirs };
}
