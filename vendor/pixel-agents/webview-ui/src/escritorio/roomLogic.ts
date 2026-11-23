// escritorio-ia: arquivo novo. Lógica pura do modal de sala e do navegador de pastas.
import type { DirListing, EscritorioApi, HostView } from './api.js';
import { chipAction } from './hostsLogic.js';

/** O que o modal mostra antes de um servidor ser escolhido (também a primeira opção do <select>). */
export const ROOM_HOST_PLACEHOLDER = 'Escolha um servidor';

/** O formulário do modal; `alias` vazio é "nenhum servidor escolhido". */
export interface RoomForm {
  alias: string;
  path: string;
  name: string;
  nameTouched: boolean;
  error: string | null;
}

/** Abrir o modal: nada escolhido. Nunca sugere um servidor (o primeiro do ~/.ssh/config não é escolha do usuário). */
export function openRoomForm(): RoomForm {
  return { alias: '', path: '', name: '', nameTouched: false, error: null };
}

/** Trocar de servidor: limpa a pasta e o erro (o nome digitado fica). Não conecta. */
export function selectRoomHost(form: RoomForm, alias: string): RoomForm {
  return { ...form, alias, path: '', error: null };
}

/**
 * O controle do modal para o servidor escolhido. Conectar é sempre um clique do usuário (`Conectar` ou a senha):
 * os servidores são compartilhados, e conectar instala e inicia o serviço lá.
 * - `choose`: nenhum servidor escolhido;
 * - `connect`: parado ou em erro, botão `Conectar`;
 * - `password`: pede senha, botão `Informar a senha`;
 * - `wait`: conexão em andamento;
 * - `browse`: conectado, o navegador de pastas aparece;
 * - `none`: só a mensagem (a identidade do servidor mudou).
 */
export type RoomHostStep = 'choose' | 'connect' | 'password' | 'wait' | 'browse' | 'none';

export function roomHostStep(host: HostView | undefined): RoomHostStep {
  if (!host) return 'choose';
  switch (host.status.state) {
    case 'idle':
    case 'error':
    case 'unsupported':
      return 'connect';
    case 'needs_password':
    case 'auth_required':
      return 'password';
    case 'connected':
      return 'browse';
    case 'connecting':
    case 'installing':
    case 'tunneling':
    case 'reconnecting':
      return 'wait';
    default:
      return 'none'; // host_key_changed
  }
}

/**
 * O que os botões do servidor escolhido fazem: `password` abre o diálogo de senha (servidor que pede senha, ou que o
 * app ainda não conhece: lá o campo em branco é entrar com chave); `connect` conecta direto (senha lembrada ou login
 * por chave antes); `none` nos outros passos.
 */
export function roomConnectAction(host: HostView | undefined): 'password' | 'connect' | 'none' {
  const step = roomHostStep(host);
  if (step === 'password') return 'password';
  if (step !== 'connect' || !host) return 'none';
  return chipAction(host) === 'connect' ? 'connect' : 'password';
}

/** O botão `Conectar` sem diálogo: só com o servidor parado ou em erro e o app sabendo como entrar. */
export async function connectRoomHost(api: EscritorioApi, host: HostView | undefined): Promise<void> {
  if (!host || roomConnectAction(host) !== 'connect') return;
  try {
    await api.hosts.connect(host.alias);
  } catch {
    /* o estado (e a mensagem) chega por hosts.onChange */
  }
}

export const ABSOLUTE_PATH_ERROR = 'Digite um caminho absoluto, começando com /.';

/** O serviço só aceita caminho absoluto do servidor (POSIX): começa com `/`, sem caracteres de controle. */
export function isAbsoluteRemotePath(p: string): boolean {
  // eslint-disable-next-line no-control-regex
  return p.trim().startsWith('/') && !/[\u0000-\u001f\u007f]/.test(p);
}

/**
 * `Digitar caminho`: usa o texto como pasta da sala (sem barras no fim) e sugere o nome. Só texto: nada aqui
 * conecta nem fala com a API. Um caminho relativo deixa a pasta como estava e mostra o erro.
 */
export function typeRoomPath(form: RoomForm, typed: string): RoomForm {
  if (!isAbsoluteRemotePath(typed)) return { ...form, error: ABSOLUTE_PATH_ERROR };
  const path = typed.trim().replace(/\/+$/, '') || '/';
  return { ...form, path, name: form.nameTouched ? form.name : defaultRoomName(path), error: null };
}

/** O que o modal faz com a API: abrir e escolher nunca a usam; só `connect` (o botão) conecta. */
export function createRoomModalController(api: EscritorioApi) {
  return {
    open: (): RoomForm => openRoomForm(),
    select: (form: RoomForm, alias: string): RoomForm => selectRoomHost(form, alias),
    typePath: (form: RoomForm, typed: string): RoomForm => typeRoomPath(form, typed),
    connect: (host: HostView | undefined): Promise<void> => connectRoomHost(api, host),
  };
}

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
  if (!isAbsoluteRemotePath(input.path)) return { ok: false, error: ABSOLUTE_PATH_ERROR };
  if (!name) return { ok: false, error: 'Dê um nome à sala.' };
  try {
    await api.rooms.add({ hostAlias: input.hostAlias, path: input.path, name });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorText(e, 'Não foi possível salvar a sala.') };
  }
}
