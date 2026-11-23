import type { ServiceBundle } from "./bundle.js";
import { ensureService, InstallError } from "./installer.js";
import type { PasswordVault } from "./passwordVault.js";
import { ServiceClient } from "./serviceClient.js";
import { SshError, type SshExec } from "./sshExec.js";
import { openTunnel, type Tunnel } from "./tunnel.js";

export type HostState = "idle" | "needs_password" | "connecting" | "installing" | "tunneling" | "connected"
  | "reconnecting" | "auth_required" | "host_key_changed" | "unsupported" | "error";

export interface HostStatus { state: HostState; message: string | null; deferredUpdate: boolean; serviceVersion: string | null }

export interface HostConnectionDeps {
  host: string;
  exec: SshExec;
  vault: PasswordVault;
  bundle: ServiceBundle;
  backoffMs?: number[];
  ensure?: typeof ensureService;
  open?: typeof openTunnel;
  createClient?: (url: string, token: string, cursors: Map<string, number>) => ServiceClient;
}

const DEFAULT_BACKOFF_MS = [1000, 2000, 5000, 10000, 30000];
const BUSY: readonly HostState[] = ["connecting", "installing", "tunneling", "connected"];

const MSG_NEEDS_PASSWORD = "Digite a senha do servidor.";
const MSG_AUTH_REQUIRED = "Senha recusada pelo servidor. Digite a senha novamente.";
const MSG_HOST_KEY_CHANGED = "A identidade do servidor mudou. Confirme antes de continuar.";
const MSG_AUTH_EXHAUSTED =
  "O servidor encerrou o login: tentativas de autenticação demais (verifique as chaves carregadas no ssh-agent).";
const MSG_UNREACHABLE = "Servidor inacessível. Tentando novamente…";
const MSG_START_FAILED = "O serviço não iniciou no servidor. Tentando novamente…";
const MSG_LOST = "Conexão perdida. Tentando reconectar…";

/** Texto fixo por classe de falha: a mensagem de um SshError é em inglês e pode trazer o stderr. */
function retryMessage(error: unknown): string {
  if (error instanceof SshError && (error.kind === "unreachable" || error.kind === "timeout")) return MSG_UNREACHABLE;
  if (error instanceof InstallError && error.kind === "start_failed") return MSG_START_FAILED;
  return MSG_LOST;
}

/** Interrompe uma tentativa cancelada por `disconnect()`. */
const CANCELLED = Symbol("cancelled");

function quietly(fn: () => void): void {
  try {
    fn();
  } catch {
    /* fechar o que já caiu não pode quebrar a máquina de estados */
  }
}

/** O que uma tentativa abriu (túnel e cliente); vira a sessão quando conecta. */
class Link {
  tunnel: Tunnel | null = null;
  client: ServiceClient | null = null;
  private closed = false;

  constructor(readonly gen: number) {}

  get isClosed(): boolean {
    return this.closed;
  }

  /** Guarda o túnel; se o elo já foi fechado (disconnect durante a abertura), fecha-o na hora. */
  holdTunnel(tunnel: Tunnel): void {
    this.tunnel = tunnel;
    if (this.closed) quietly(() => tunnel.close());
  }

  holdClient(client: ServiceClient): void {
    this.client = client;
    if (this.closed) quietly(() => client.close());
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const { client, tunnel } = this;
    if (client) quietly(() => client.close());
    if (tunnel) quietly(() => tunnel.close());
  }
}

/**
 * Conexão com um servidor: garante o serviço, abre o túnel e conecta o cliente do protocolo;
 * reconecta com espera crescente quando a conexão cai, sem nunca insistir com uma senha recusada.
 */
export class HostConnection {
  private readonly host: string;
  private readonly exec: SshExec;
  private readonly vault: PasswordVault;
  private readonly bundle: ServiceBundle;
  private readonly backoffMs: number[];
  private readonly ensure: typeof ensureService;
  private readonly open: typeof openTunnel;
  private readonly createClient: (url: string, token: string, cursors: Map<string, number>) => ServiceClient;
  /** Os mesmos cursores para todos os clientes deste servidor: a reconexão continua de onde parou. */
  private readonly cursors = new Map<string, number>();
  private readonly statusListeners = new Set<(s: HostStatus) => void>();
  private readonly clientListeners = new Set<(c: ServiceClient) => void>();
  private current: HostStatus = { state: "idle", message: null, deferredUpdate: false, serviceVersion: null };
  /** Muda a cada `disconnect()`: uma tentativa em andamento percebe que foi cancelada. */
  private generation = 0;
  private link: Link | null = null;
  private timer: NodeJS.Timeout | null = null;
  private backoffIndex = 0;
  /** Zera a espera quando a sessão fica de pé pelo último passo dela (um crash loop não volta a 1 s). */
  private stableTimer: NodeJS.Timeout | null = null;
  private inflight: Promise<void> | null = null;
  /** A abertura de túnel em andamento; resolve depois que o túnel aberto foi guardado (ou fechado). */
  private opening: Promise<void> | null = null;
  private readonly pendingStatus: HostStatus[] = [];
  private emitting = false;

  constructor(deps: HostConnectionDeps) {
    this.host = deps.host;
    this.exec = deps.exec;
    this.vault = deps.vault;
    this.bundle = deps.bundle;
    this.backoffMs = deps.backoffMs && deps.backoffMs.length > 0 ? [...deps.backoffMs] : [...DEFAULT_BACKOFF_MS];
    this.ensure = deps.ensure ?? ensureService;
    this.open = deps.open ?? openTunnel;
    this.createClient = deps.createClient ?? ((url, token, cursors) => new ServiceClient({ url, token, cursors }));
  }

  get status(): HostStatus {
    return { ...this.current };
  }

  /** O cliente conectado do momento; null fora do estado `connected`. */
  get client(): ServiceClient | null {
    return this.current.state === "connected" ? (this.link?.client ?? null) : null;
  }

  onStatus(fn: (s: HostStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => {
      this.statusListeners.delete(fn);
    };
  }

  /** Chamado a cada (re)conexão com o cliente novo, antes do `connect()` dele: assine os eventos aqui. */
  onClient(fn: (c: ServiceClient) => void): () => void {
    this.clientListeners.add(fn);
    return () => {
      this.clientListeners.delete(fn);
    };
  }

  /**
   * Conecta (ou tenta de novo agora, se estiver em `reconnecting`). Resolve quando a primeira tentativa
   * termina, conectada, num estado terminal ou em `reconnecting`; nunca rejeita: o resultado fica em `status`.
   * Em `auth_required` e `needs_password`, só uma senha nova abre uma tentativa.
   */
  async connect(password?: { value: string; remember: boolean }): Promise<void> {
    // O cofre guarda na memória antes de gravar o arquivo: um erro ao "lembrar" não impede a conexão.
    if (password) quietly(() => this.vault.set(this.host, password.value, { remember: password.remember }));
    const { state } = this.current;
    if (BUSY.includes(state)) return;
    if (!password && (state === "auth_required" || state === "needs_password")) {
      // Review Focus 1: nenhum ssh.exe até o usuário informar uma senha. O aviso sai de novo, para a
      // tela pedir a senha; disconnect() + connect() continua sendo o recomeço explícito.
      this.emit();
      return;
    }
    if (state === "reconnecting") this.clearTimer();
    else this.backoffIndex = 0;
    await this.startAttempt();
  }

  /**
   * Cancela reconexões e a tentativa em andamento, fecha cliente e túnel e volta a `idle`. Se um túnel
   * estiver abrindo, resolve só depois que ele terminar de abrir e for fechado (no máximo o tempo de
   * prontidão do túnel), para que nenhum ssh.exe sobreviva ao disconnect.
   */
  async disconnect(): Promise<void> {
    this.generation++;
    this.clearTimer();
    this.clearStableTimer();
    const link = this.link;
    this.link = null;
    link?.close();
    this.update({ state: "idle", message: null });
    const opening = this.opening;
    if (opening) await opening;
  }

  private startAttempt(): Promise<void> {
    // O elo anterior já está fechado (queda, falha ou disconnect); fechar de novo só garante.
    this.link?.close();
    this.clearStableTimer();
    const link = new Link(this.generation);
    this.link = link;
    this.update({ state: "connecting", message: null });
    const previous = this.inflight;
    const run = (async () => {
      // Uma tentativa por vez, inclusive a cancelada que ainda está terminando.
      if (previous) await previous;
      if (this.isLive(link)) await this.attempt(link);
    })();
    this.inflight = run;
    const settled = () => {
      if (this.inflight === run) this.inflight = null;
    };
    void run.then(settled, settled);
    return run;
  }

  private isLive(link: Link): boolean {
    return !link.isClosed && link.gen === this.generation;
  }

  private check(link: Link): void {
    if (!this.isLive(link)) throw CANCELLED;
  }

  private async attempt(link: Link): Promise<void> {
    let pw: string | null = null;
    try {
      pw = this.vault.get(this.host);
      const result = await this.ensure({
        exec: this.exec, host: this.host, password: pw, bundle: this.bundle,
        onStep: (step) => {
          // `checking` mantém o estado; enviar, instalar ou iniciar o serviço é `installing`.
          if (step !== "checking" && this.isLive(link)) this.update({ state: "installing" });
        },
      });
      this.check(link);
      this.update({ state: "tunneling", deferredUpdate: result.deferredUpdate, serviceVersion: result.serviceVersion });
      this.check(link);
      // O túnel vai para o elo assim que abre: se um disconnect chegou durante a abertura, fecha na hora.
      const held = this.open({ exec: this.exec, host: this.host, remotePort: result.port, password: pw }).then((t) => {
        link.holdTunnel(t);
        return t;
      });
      const opening = held.then(() => {}, () => {});
      this.opening = opening;
      void opening.then(() => {
        if (this.opening === opening) this.opening = null;
      });
      const tunnel = await held;
      this.check(link);
      const client = this.createClient(`ws://127.0.0.1:${tunnel.localPort}/`, result.token, this.cursors);
      link.holdClient(client);

      // A primeira das duas metades a cair (o ssh.exe do túnel ou o socket) é uma queda só.
      let up = false;
      let dropped = false;
      const onDrop = () => {
        if (dropped || link.isClosed) return;
        dropped = true;
        if (up) this.handleDrop(link);
      };
      void tunnel.exited.then(onDrop, onDrop);
      client.on("closed", onDrop);

      // Ruling R8: o cliente emite na hora em que as mensagens chegam; quem assina depois do
      // connect() perde o resync e os envelopes reenviados logo após o welcome.
      for (const fn of [...this.clientListeners]) {
        if (!this.isLive(link)) break;
        quietly(() => fn(client));
      }
      this.check(link);
      await client.connect();
      this.check(link);
      if (dropped) throw new Error("a conexão caiu durante o hello");
      up = true;
      // A espera só volta ao começo se a sessão ficar de pé (armado antes do aviso: um ouvinte pode desconectar).
      this.armStableTimer(link);
      this.update({ state: "connected", message: null });
    } catch (error) {
      const live = this.isLive(link);
      // Nada do que a tentativa abriu sobrevive a uma falha.
      link.close();
      // Uma senha recusada nunca é usada de novo, nem quando a tentativa já tinha sido cancelada.
      if (pw !== null && error instanceof SshError && error.kind === "auth_failed") this.forget(pw);
      if (!live || error === CANCELLED) return;
      this.fail(error, pw, link.gen);
    }
  }

  private fail(error: unknown, pw: string | null, gen: number): void {
    if (error instanceof SshError && error.kind === "auth_failed") {
      // Sem senha (só a chave) não é falha: falta a senha. Com senha, a senha já foi descartada.
      if (pw === null) this.update({ state: "needs_password", message: MSG_NEEDS_PASSWORD });
      else this.update({ state: "auth_required", message: MSG_AUTH_REQUIRED });
      return;
    }
    if (error instanceof SshError && error.kind === "host_key_changed") {
      this.update({ state: "host_key_changed", message: MSG_HOST_KEY_CHANGED });
      return;
    }
    if (error instanceof SshError && error.kind === "auth_exhausted") {
      // Cada nova tentativa seria mais uma falha de login no servidor compartilhado (fail2ban). A senha nem
      // chegou a ser testada: fica no cofre.
      this.update({ state: "error", message: MSG_AUTH_EXHAUSTED });
      return;
    }
    // As mensagens do instalador já vêm em pt-BR, dos nossos scripts (o logTail, com o stderr, não aparece).
    if (error instanceof InstallError && error.kind === "unsupported") {
      this.update({ state: "unsupported", message: error.message });
      return;
    }
    if (error instanceof InstallError && error.kind === "install_failed") {
      // Uma instalação que falhou falharia igual de novo; repeti-la a cada 30 s pesaria no servidor compartilhado.
      this.update({ state: "error", message: error.message });
      return;
    }
    this.retryLater(gen, retryMessage(error));
  }

  /**
   * Descarta a senha recusada, da memória e do arquivo. Uma senha diferente, guardada por um connect()
   * durante a tentativa, ainda não foi testada e fica para a próxima.
   */
  private forget(pw: string): void {
    let stored: string | null = pw;
    try {
      stored = this.vault.get(this.host);
    } catch {
      /* na dúvida, descarta */
    }
    // Com erro de disco, invalidate() já limpou a memória, mas uma senha lembrada pode continuar no arquivo
    // e voltar no próximo vault.get(). Nada a tenta sozinho: de auth_required só se sai com uma senha nova;
    // um disconnect() + connect() explícito (ou reiniciar o app) ainda a leria do arquivo (caso em aberto).
    if (stored === pw) quietly(() => this.vault.invalidate(this.host));
  }

  private handleDrop(link: Link): void {
    if (!this.isLive(link)) return;
    this.clearStableTimer();
    link.close();
    this.retryLater(link.gen, MSG_LOST);
  }

  private retryLater(gen: number, message: string): void {
    this.update({ state: "reconnecting", message });
    // Um ouvinte pode ter chamado disconnect() ou connect() durante a notificação.
    if (gen !== this.generation || this.current.state !== "reconnecting") return;
    this.clearTimer();
    const delay = this.backoffMs[Math.min(this.backoffIndex, this.backoffMs.length - 1)]!;
    this.backoffIndex++;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (gen !== this.generation || this.current.state !== "reconnecting") return;
      void this.startAttempt();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }

  /**
   * Uma sessão que cai logo depois do welcome (crash loop do serviço) não zera a espera: cada volta faz
   * dois logins SSH no servidor compartilhado. Só depois do último passo da espera conectado ela recomeça.
   */
  private armStableTimer(link: Link): void {
    this.clearStableTimer();
    this.stableTimer = setTimeout(() => {
      this.stableTimer = null;
      if (this.isLive(link) && this.current.state === "connected") this.backoffIndex = 0;
    }, this.backoffMs[this.backoffMs.length - 1]!);
  }

  private clearStableTimer(): void {
    if (this.stableTimer === null) return;
    clearTimeout(this.stableTimer);
    this.stableTimer = null;
  }

  private update(patch: Partial<HostStatus>): void {
    const prev = this.current;
    const next = { ...prev, ...patch };
    if (next.state === prev.state && next.message === prev.message
      && next.deferredUpdate === prev.deferredUpdate && next.serviceVersion === prev.serviceVersion) return;
    this.current = next;
    this.emit();
  }

  /** Entrega o estado atual a todos os ouvintes (também usado para repetir o aviso de senha). */
  private emit(): void {
    this.pendingStatus.push(this.current);
    // Um ouvinte que reage a uma mudança (ex.: chama disconnect()) gera outra: ela sai depois desta,
    // para todos, na ordem em que aconteceram.
    if (this.emitting) return;
    this.emitting = true;
    try {
      for (let s = this.pendingStatus.shift(); s; s = this.pendingStatus.shift()) {
        const status = s;
        // Cada ouvinte recebe a sua cópia; um ouvinte com defeito não afeta os outros nem a conexão.
        for (const fn of [...this.statusListeners]) quietly(() => fn({ ...status }));
      }
    } finally {
      this.emitting = false;
    }
  }
}
