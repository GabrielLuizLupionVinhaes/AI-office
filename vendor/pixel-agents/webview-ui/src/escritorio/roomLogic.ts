// escritorio-ia: arquivo novo. Lógica pura do modal de sala e do navegador de pastas.
import type { DirListing, EscritorioApi } from './api.js';

/** Último segmento da pasta (sugestão de nome da sala). */
export function defaultRoomName(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

export interface BrowserEntry {
  label: string;
  path: string;
}

/** Entradas navegáveis: o pai (`..`, quando existe) e só as pastas. */
export function browserEntries(listing: DirListing): BrowserEntry[] {
  const entries: BrowserEntry[] = [];
  if (listing.parent !== null) entries.push({ label: '..', path: listing.parent });
  for (const d of listing.dirs) entries.push({ label: d.name, path: d.path });
  return entries;
}

/**
 * Pastas onde o navegador tenta começar. O serviço (`fs.listDirs`) só aceita caminho absoluto
 * e não expande `~`, e `host.info` não traz a pasta pessoal: tenta-se `/home/<usuário>`
 * (usuário do `~/.ssh/config`), depois `/root` e por fim `/`.
 */
export function startCandidates(user: string | null): string[] {
  const out: string[] = [];
  if (user && user !== 'root') out.push(`/home/${user}`);
  out.push('/root', '/');
  return out;
}

export async function loadStartListing(
  listDirs: (alias: string, path: string) => Promise<DirListing>,
  alias: string,
  user: string | null,
): Promise<DirListing> {
  let last: unknown = new Error('Pasta não encontrada.');
  for (const p of startCandidates(user)) {
    try {
      return await listDirs(alias, p);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

export function errorText(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export async function saveRoom(
  api: EscritorioApi,
  input: { hostAlias: string; path: string; name: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const name = input.name.trim();
  if (!input.hostAlias) return { ok: false, error: 'Escolha um servidor.' };
  if (!input.path) return { ok: false, error: 'Escolha uma pasta.' };
  if (!name) return { ok: false, error: 'Dê um nome à sala.' };
  try {
    await api.rooms.add({ hostAlias: input.hostAlias, path: input.path, name });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorText(e, 'Não foi possível salvar a sala.') };
  }
}
