import WebSocket from "ws";
import {
  PROTOCOL_VERSION, type AgentSummary, type ClientMessage, type ClientRequest, type EventEnvelope, type ServiceMessage,
} from "@escritorio-ia/protocol";

export interface ServiceClientEvents {
  event(envelope: EventEnvelope): void;
  agent(summary: AgentSummary): void;
  welcome(agents: AgentSummary[]): void;
  closed(reason: string): void;
  /** O log do serviço ficou atrás do cursor (queda forte): recarregar o histórico. */
  resync(agentId: string): void;
}

export class ServiceRequestError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = "ServiceRequestError";
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const NORMAL_CLOSURE = 1000;

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

/**
 * Cliente do protocolo do serviço, sobre um WebSocket. Os eventos são emitidos de forma síncrona,
 * na ordem em que as mensagens chegam: quem quiser ver o `resync` e os envelopes reenviados logo
 * depois do `welcome` precisa assinar (`on`) ANTES de chamar `connect()`.
 *
 * O mapa `cursors` recebido é o mesmo que o cliente atualiza e expõe (nunca é copiado), para que
 * uma reconexão continue de onde a anterior parou.
 */
export class ServiceClient {
  readonly cursors: Map<string, number>;
  private readonly url: string;
  private readonly token: string;
  private readonly requestTimeoutMs: number;
  private readonly WebSocketImpl: typeof WebSocket;
  private readonly listeners = new Map<keyof ServiceClientEvents, Set<(...args: never[]) => void>>();
  private readonly pending = new Map<string, Pending>();
  private socket: WebSocket | null = null;
  private counter = 0;
  private welcomed = false;
  private closedEmitted = false;
  private settleConnect: { resolve(a: AgentSummary[]): void; reject(e: Error): void; timer: NodeJS.Timeout } | null = null;

  constructor(opts: {
    url: string; token: string; cursors: Map<string, number>; requestTimeoutMs?: number; WebSocketImpl?: typeof WebSocket;
  }) {
    this.url = opts.url;
    this.token = opts.token;
    this.cursors = opts.cursors;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.WebSocketImpl = opts.WebSocketImpl ?? WebSocket;
  }

  on<K extends keyof ServiceClientEvents>(name: K, fn: ServiceClientEvents[K]): () => void {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    set.add(fn as (...args: never[]) => void);
    return () => {
      set.delete(fn as (...args: never[]) => void);
    };
  }

  private emit<K extends keyof ServiceClientEvents>(name: K, ...args: Parameters<ServiceClientEvents[K]>): void {
    for (const fn of [...(this.listeners.get(name) ?? [])]) {
      try {
        (fn as (...a: unknown[]) => void)(...args);
      } catch {
        /* um ouvinte com defeito não afeta os outros nem o cliente */
      }
    }
  }

  connect(): Promise<AgentSummary[]> {
    if (this.socket) return Promise.reject(new ServiceRequestError("invalid_state", "O cliente já foi conectado."));
    return new Promise<AgentSummary[]>((resolve, reject) => {
      let socket: WebSocket;
      try {
        socket = new this.WebSocketImpl(this.url);
      } catch (error) {
        reject(new ServiceRequestError("disconnected", `Falha ao abrir a conexão: ${errorText(error)}`));
        return;
      }
      this.socket = socket;
      const timer = setTimeout(() => {
        this.failConnect(new ServiceRequestError("timeout", "O serviço não respondeu ao hello a tempo."));
        socket.close(NORMAL_CLOSURE);
      }, this.requestTimeoutMs);
      this.settleConnect = { resolve, reject, timer };

      socket.on("open", () => {
        const hello: ClientMessage = {
          type: "hello", token: this.token, protocolVersion: PROTOCOL_VERSION,
          cursors: Object.fromEntries(this.cursors),
        };
        socket.send(JSON.stringify(hello));
      });
      socket.on("message", (data) => {
        try {
          this.handleMessage(String(data));
        } catch {
          /* mensagem malformada: ignorada */
        }
      });
      socket.on("error", () => { /* o `close` que se segue trata o fim */ });
      socket.on("close", (code, reason) => this.handleClose(code, reason.toString()));
    });
  }

  /** `opts.timeoutMs`: o prazo só deste pedido (ex.: um `agent.create` que importa uma conversa grande). */
  request<T = unknown>(request: ClientRequest, opts?: { timeoutMs?: number }): Promise<T> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN || !this.welcomed) {
      return Promise.reject(new ServiceRequestError("disconnected", "Sem conexão com o serviço."));
    }
    const id = String(++this.counter);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ServiceRequestError("timeout", "O serviço não respondeu a tempo."));
      }, opts?.timeoutMs ?? this.requestTimeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      const message: ClientMessage = { type: "request", id, request };
      try {
        socket.send(JSON.stringify(message));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new ServiceRequestError("disconnected", `Falha ao enviar: ${errorText(error)}`));
      }
    });
  }

  close(): void {
    const socket = this.socket;
    if (!socket) return;
    if (socket.readyState === WebSocket.CLOSING || socket.readyState === WebSocket.CLOSED) return;
    try {
      socket.close(NORMAL_CLOSURE);
    } catch {
      socket.terminate();
    }
  }

  private failConnect(error: Error): void {
    const settle = this.settleConnect;
    if (!settle) return;
    this.settleConnect = null;
    clearTimeout(settle.timer);
    settle.reject(error);
  }

  private handleMessage(text: string): void {
    const msg = JSON.parse(text) as ServiceMessage | null;
    if (!msg || typeof msg !== "object") return;
    switch (msg.type) {
      case "welcome":
        if (!Array.isArray(msg.agents)) return;
        this.handleWelcome(msg.agents);
        return;
      case "error":
        if (typeof msg.code === "string") {
          this.failConnect(new ServiceRequestError(msg.code, String(msg.message ?? msg.code)));
        }
        return;
      case "response":
        this.handleResponse(msg);
        return;
      case "event": {
        const env = msg.envelope;
        if (!env || typeof env.agentId !== "string" || typeof env.seq !== "number") return;
        if (env.seq <= (this.cursors.get(env.agentId) ?? 0)) return;
        this.cursors.set(env.agentId, env.seq);
        this.emit("event", env);
        return;
      }
      case "agent_updated":
        if (msg.agent && typeof msg.agent.agentId === "string") this.emit("agent", msg.agent);
        return;
      default:
    }
  }

  private handleWelcome(agents: AgentSummary[]): void {
    if (this.welcomed) return;
    this.welcomed = true;
    for (const agent of agents) {
      const cursor = this.cursors.get(agent.agentId);
      if (cursor === undefined) {
        // Um agente que ainda não mandou nada nesta sessão começa no lastSeq do welcome: o hello da reconexão pede
        // o que ele emitir durante uma queda (o serviço só reenvia aos agentes com cursor). Os eventos ao vivo
        // chegam com seq > lastSeq.
        this.cursors.set(agent.agentId, agent.lastSeq);
      } else if (cursor > agent.lastSeq) {
        this.cursors.set(agent.agentId, agent.lastSeq);
        this.emit("resync", agent.agentId);
      }
    }
    this.emit("welcome", agents);
    const settle = this.settleConnect;
    if (settle) {
      this.settleConnect = null;
      clearTimeout(settle.timer);
      settle.resolve(agents);
    }
  }

  private handleResponse(msg: Extract<ServiceMessage, { type: "response" }>): void {
    const entry = this.pending.get(msg.id);
    if (!entry) return; // expirou, ou nunca foi nossa
    this.pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(new ServiceRequestError(msg.error.code, msg.error.message));
  }

  private handleClose(code: number, text: string): void {
    const reason = text || `código ${code}`;
    this.failConnect(new ServiceRequestError("disconnected", `A conexão foi encerrada antes do welcome (${reason}).`));
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new ServiceRequestError("disconnected", `A conexão foi encerrada (${reason}).`));
      this.pending.delete(id);
    }
    if (this.closedEmitted) return;
    this.closedEmitted = true;
    this.emit("closed", reason);
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
