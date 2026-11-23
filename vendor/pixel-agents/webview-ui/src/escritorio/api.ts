// escritorio-ia: arquivo novo. A API que o preload do app expõe em `window.escritorio` (app/src/preload/preload.ts
// implementa exatamente esta interface; app/src/main/ipc.ts confere que os tipos batem com os do processo principal).
// Fora do app (o webview num navegador comum), `window.escritorio` não existe e o escritório se comporta como o
// original.
import type {
  AgentSummary, ClientRequest, DirListing, EventEnvelope, SessionSummary,
} from '@escritorio-ia/protocol';

export type { AgentSummary, ClientRequest, DirListing, EventEnvelope, SessionSummary };

/** Estados da conexão com um servidor (HostConnection do app). */
export type HostState =
  | 'idle'
  | 'needs_password'
  | 'connecting'
  | 'installing'
  | 'tunneling'
  | 'connected'
  | 'reconnecting'
  | 'auth_required'
  | 'host_key_changed'
  | 'unsupported'
  | 'error';

export interface HostStatus {
  state: HostState;
  message: string | null;
  deferredUpdate: boolean;
  serviceVersion: string | null;
}

/** Um servidor do `~/.ssh/config`. Nunca traz senha: só se há uma lembrada. */
export interface HostView {
  alias: string;
  hostName: string | null;
  user: string | null;
  status: HostStatus;
  /** Tem pelo menos uma sala. */
  inUse: boolean;
  rememberedPassword: boolean;
  /** Já entrou só com a chave SSH (sem senha conhecida): conectar não precisa pedir senha. */
  keyAuth: boolean;
}

/** Uma sala: uma pasta de um servidor. No escritório ela é o Directory `room://<roomId>`. */
export interface Room {
  roomId: string;
  hostAlias: string;
  path: string;
  name: string;
}

/** Um agente remoto: o servidor (alias do `~/.ssh/config`) e o id do agente no serviço. */
export interface AgentKey {
  hostAlias: string;
  agentId: string;
}

export interface EscritorioApi {
  hosts: {
    list(): Promise<HostView[]>;
    connect(alias: string, password?: { value: string; remember: boolean }): Promise<void>;
    disconnect(alias: string): Promise<void>;
    onChange(fn: (hosts: HostView[]) => void): () => void;
  };
  rooms: {
    list(): Promise<Room[]>;
    add(input: { hostAlias: string; path: string; name: string }): Promise<Room>;
    remove(roomId: string): Promise<void>;
    listDirs(hostAlias: string, path: string): Promise<DirListing>;
    /** Novo agente na sala; o app abre o chat dele. */
    launch(roomId: string): Promise<void>;
    /** Conversas antigas do servidor na pasta da sala, da mais recente; `limit` até 30. */
    listSessions(roomId: string, offset: number, limit: number): Promise<{ sessions: SessionSummary[]; hasMore: boolean }>;
    /** Cria um agente na sala com a conversa (`fork`: uma cópia; senão continua a original) e abre o chat dele. */
    importSession(roomId: string, sessionId: string, fork: boolean): Promise<void>;
    /** Agentes abertos por sala (a sala só pode ser removida sem eles). */
    agentCounts(): Promise<Record<string, number>>;
  };
  chat: {
    keyOf(officeAgentId: number): Promise<AgentKey | null>;
    /** O último resumo do agente que o app viu (welcome/agent_updated); null se o app ainda não o viu. */
    summaryOf(key: AgentKey): Promise<AgentSummary | null>;
    /** Repassa ao ServiceClient do servidor (só pedidos deste agente, e `host.info`). */
    request<T = unknown>(key: AgentKey, request: ClientRequest): Promise<T>;
    subscribe(key: AgentKey, fn: (e: EventEnvelope) => void): () => void;
    onAgentSummary(fn: (key: AgentKey, s: AgentSummary) => void): () => void;
    /** Repassa o resync do ServiceClient (o histórico do agente precisa ser recarregado). */
    onResync(fn: (key: AgentKey) => void): () => void;
    /** O chat visível (para os avisos); null quando nenhum está aberto. */
    setFocused(key: AgentKey | null): void;
  };
  /** Aviso clicado ou agente recém-lançado: abrir o chat deste agente do escritório. */
  onOpenChat(fn: (officeAgentId: number) => void): () => void;
  /** O resumo do que aconteceu com o app fechado: um aviso por abertura do app, no topo do escritório. */
  away: {
    /** O aviso ainda não dispensado, ou null. */
    get(): Promise<string | null>;
    /** O usuário dispensou o aviso: não volta nesta execução (nem numa página recarregada). */
    dismiss(): void;
    onChange(fn: (text: string | null) => void): () => void;
  };
  /**
   * "Minhas músicas": os arquivos de áudio de uma pasta do PC escolhida pelo usuário. Cada faixa toca em
   * `escritorio-music://track/<id>` (o número da última listagem); a página nunca manda caminho.
   */
  music: {
    /** Lista de novo a pasta escolhida. */
    get(): Promise<MusicLibrary>;
    /** Abre o seletor de pastas do Windows; cancelado, devolve a listagem de antes. */
    chooseFolder(): Promise<MusicLibrary>;
  };
}

export interface MusicTrack {
  id: number;
  /** O nome do arquivo, sem a extensão. */
  title: string;
}

export interface MusicLibrary {
  /** A pasta escolhida (null: nenhuma ainda). */
  folder: string | null;
  tracks: MusicTrack[];
  /** A pasta não pôde ser lida (ex.: apagada). */
  error: string | null;
}

declare global {
  interface Window {
    /** Só existe dentro do app (preload do Electron). */
    escritorio?: EscritorioApi;
  }
}
