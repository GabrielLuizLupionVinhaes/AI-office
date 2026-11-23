// escritorio-ia: arquivo novo. A API que o preload do app expõe em `window.escritorio` (app/src/preload/preload.ts
// implementa exatamente esta interface; app/src/main/ipc.ts confere que os tipos batem com os do processo principal).
// Fora do app (o webview num navegador comum), `window.escritorio` não existe e o escritório se comporta como o
// original.
import type { AgentSummary, ClientRequest, DirListing, EventEnvelope } from '@escritorio-ia/protocol';

export type { AgentSummary, ClientRequest, DirListing, EventEnvelope };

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
}

declare global {
  interface Window {
    /** Só existe dentro do app (preload do Electron). */
    escritorio?: EscritorioApi;
  }
}
