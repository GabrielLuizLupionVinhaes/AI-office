import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentSummary } from "@escritorio-ia/protocol";
import { HostConnection, type HostState, type HostStatus } from "../src/hostConnection.js";
import type * as Api from "../src/index.js";
import { InstallError, type EnsureResult, type ensureService, type InstallStep } from "../src/installer.js";
import { PasswordVault, type Cipher } from "../src/passwordVault.js";
import { ServiceRequestError, type ServiceClient } from "../src/serviceClient.js";
import { SshError, type SshExec } from "../src/sshExec.js";
import type { Tunnel } from "../src/tunnel.js";

const HOST = "vps-teste";
const RESULT: EnsureResult = { port: 41000, token: "tok-1", serviceVersion: "1.0.0", deferredUpdate: false };

type EnsureOpts = Parameters<typeof ensureService>[0];

/** Túnel falso: `exited` resolve quando o teste derruba o ssh.exe ou quando alguém chama `close()`. */
class FakeTunnel {
  readonly process = {} as ChildProcess;
  readonly exited: Promise<{ code: number | null; stderr: string }>;
  closeCalls = 0;
  private finish!: (v: { code: number | null; stderr: string }) => void;
  constructor(readonly localPort: number, readonly remotePort: number, readonly password: string | null) {
    this.exited = new Promise((resolve) => (this.finish = resolve));
  }
  /** Como o túnel real: fechar mata o ssh.exe, e então o `exited` resolve. */
  close(): void {
    this.closeCalls++;
    this.finish({ code: null, stderr: "" });
  }
  /** O ssh.exe do túnel caiu sozinho. */
  exit(code: number | null = 255): void {
    this.finish({ code, stderr: "" });
  }
}

/** Cliente falso: guarda o que recebeu e deixa o teste dirigir o `connect()` e o `closed`. */
class FakeClient {
  /** Os cursores como estavam quando o cliente foi criado. */
  readonly cursorsAtStart: Array<[string, number]>;
  closeCalls = 0;
  connectCalls = 0;
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  private pending: { resolve(agents: AgentSummary[]): void; reject(error: Error): void } | null = null;
  private dropped = false;
  constructor(
    readonly url: string,
    readonly token: string,
    readonly cursors: Map<string, number>,
    private readonly script: (client: FakeClient) => void,
  ) {
    this.cursorsAtStart = [...cursors];
  }
  on(name: string, fn: (...args: unknown[]) => void): () => void {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }
  emit(name: string, ...args: unknown[]): void {
    for (const fn of [...(this.listeners.get(name) ?? [])]) fn(...args);
  }
  connect(): Promise<AgentSummary[]> {
    this.connectCalls++;
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
      this.script(this);
    });
  }
  /** O serviço respondeu ao hello. */
  welcome(): void {
    const pending = this.pending;
    this.pending = null;
    pending?.resolve([]);
  }
  /** O serviço recusou o hello (token, versão do protocolo...). */
  refuse(error: Error): void {
    const pending = this.pending;
    this.pending = null;
    pending?.reject(error);
  }
  /** Como o ServiceClient real quando o socket fecha: um connect pendente falha e `closed` sai uma vez. */
  drop(reason = "código 1006"): void {
    if (this.dropped) return;
    this.dropped = true;
    this.refuse(new ServiceRequestError("disconnected", "A conexão foi encerrada antes do welcome."));
    this.emit("closed", reason);
  }
  close(): void {
    this.closeCalls++;
    this.drop("código 1000");
  }
}

interface Scripts {
  /** Comportamento da n-ésima chamada a `ensure` (padrão: devolve RESULT). */
  ensure?: (n: number, opts: EnsureOpts) => EnsureResult | Promise<EnsureResult>;
  /** Antes de devolver o n-ésimo túnel: lançar = `openTunnel` rejeitou; uma promessa segura a abertura. */
  open?: (n: number) => void | Promise<void>;
  /** Roda dentro de `connect()` do n-ésimo cliente (padrão: welcome na hora). */
  client?: (client: FakeClient, n: number) => void;
  backoffMs?: number[];
}

function reversingCipher(): Cipher {
  return {
    isAvailable: () => true,
    encrypt: (plain) => Buffer.from(plain, "utf8").reverse(),
    decrypt: (data) => Buffer.from(data).reverse().toString("utf8"),
  };
}

const refused = () => new SshError("auth_failed", "ssh failed (auth_failed, code 255)", "Permission denied");

/** Deixa correr as promessas pendentes (o setImmediate não é falsificado). */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const exec = { marker: "exec" } as unknown as SshExec;
const bundle = { tarGzPath: "C:/nao/usado.tar.gz", version: "1.0.0" };
const tmpDirs: string[] = [];
const connections: HostConnection[] = [];

function harness(scripts: Scripts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "host-conn-"));
  tmpDirs.push(dir);
  const vaultFile = join(dir, "passwords.json");
  const vault = new PasswordVault({ file: vaultFile, cipher: reversingCipher() });
  const ensureCalls: Array<{ host: string; password: string | null; exec: SshExec; bundle: unknown }> = [];
  const openCalls: Array<{ host: string; remotePort: number; password: string | null; exec: SshExec }> = [];
  const tunnels: FakeTunnel[] = [];
  const clients: FakeClient[] = [];
  const statuses: HostStatus[] = [];

  const conn = new HostConnection({
    host: HOST,
    exec,
    vault,
    bundle,
    backoffMs: scripts.backoffMs ?? [100, 200, 500],
    ensure: async (opts) => {
      const n = ensureCalls.length;
      ensureCalls.push({ host: opts.host, password: opts.password, exec: opts.exec, bundle: opts.bundle });
      return scripts.ensure ? await scripts.ensure(n, opts) : RESULT;
    },
    open: async (opts) => {
      const n = openCalls.length;
      openCalls.push({ host: opts.host, remotePort: opts.remotePort, password: opts.password, exec: opts.exec });
      await scripts.open?.(n);
      const tunnel = new FakeTunnel(50_000 + n, opts.remotePort, opts.password);
      tunnels.push(tunnel);
      return tunnel as unknown as Tunnel;
    },
    createClient: (url, token, cursors) => {
      const n = clients.length;
      const client = new FakeClient(url, token, cursors, (c) => (scripts.client ? scripts.client(c, n) : c.welcome()));
      clients.push(client);
      return client as unknown as ServiceClient;
    },
  });
  connections.push(conn);
  conn.onStatus((s) => statuses.push(s));
  return {
    conn, vault, vaultFile, ensureCalls, openCalls, tunnels, clients, statuses,
    states: (): HostState[] => statuses.map((s) => s.state),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(async () => {
  let timersLeft = 0;
  try {
    for (const conn of connections.splice(0)) await conn.disconnect();
    timersLeft = vi.getTimerCount();
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
    for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  }
  // Depois do disconnect não pode sobrar nenhuma reconexão agendada.
  expect(timersLeft).toBe(0);
});

describe("HostConnection", () => {
  it("goes idle → connecting → tunneling → connected", async () => {
    const h = harness();
    expect(h.conn.status).toEqual({ state: "idle", message: null, deferredUpdate: false, serviceVersion: null });
    expect(h.conn.client).toBeNull();

    await h.conn.connect();

    expect(h.states()).toEqual(["connecting", "tunneling", "connected"]);
    expect(h.conn.status).toEqual({ state: "connected", message: null, deferredUpdate: false, serviceVersion: "1.0.0" });
    expect(h.ensureCalls).toEqual([{ host: HOST, password: null, exec, bundle }]);
    expect(h.openCalls).toEqual([{ host: HOST, remotePort: 41000, password: null, exec }]);
    const client = h.clients[0]!;
    expect(h.conn.client).toBe(client);
    expect(client.url).toBe(`ws://127.0.0.1:${h.tunnels[0]!.localPort}/`);
    expect(client.token).toBe("tok-1");
    expect(client.connectCalls).toBe(1);
    expect(h.tunnels[0]!.closeCalls).toBe(0);
  });

  it("asks for a password when none is known and ssh refuses", async () => {
    const h = harness({
      ensure: (_n, opts) => {
        if (opts.password === null) throw new SshError("auth_failed", "ssh failed (auth_failed, code 255)", "Permission denied");
        return RESULT;
      },
    });

    await h.conn.connect();

    expect(h.conn.status).toEqual({
      state: "needs_password", message: "Digite a senha do servidor.", deferredUpdate: false, serviceVersion: null,
    });
    expect(h.states()).toEqual(["connecting", "needs_password"]);
    expect(h.ensureCalls.map((c) => c.password)).toEqual([null]);
    expect(h.openCalls).toHaveLength(0);
    // Não é uma falha: nada fica agendado.
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.ensureCalls).toHaveLength(1);

    await h.conn.connect({ value: "segredo", remember: false });

    expect(h.conn.status.state).toBe("connected");
    expect(h.ensureCalls.map((c) => c.password)).toEqual([null, "segredo"]);
    expect(h.openCalls.map((c) => c.password)).toEqual(["segredo"]);
  });

  it("stops after auth_failed and waits for a new password", async () => {
    const h = harness({
      ensure: (_n, opts) => {
        if (opts.password !== "certa") throw new SshError("auth_failed", "ssh failed (auth_failed, code 255)", "Permission denied");
        return RESULT;
      },
    });
    h.vault.set(HOST, "errada", { remember: true });

    await h.conn.connect();

    expect(h.conn.status).toEqual({
      state: "auth_required", message: "Senha recusada pelo servidor. Digite a senha novamente.",
      deferredUpdate: false, serviceVersion: null,
    });
    expect(h.ensureCalls.map((c) => c.password)).toEqual(["errada"]);
    expect(h.vault.get(HOST)).toBeNull();
    expect(h.vault.isRemembered(HOST)).toBe(false);
    // Nenhuma reconexão agendada, nem depois de vários períodos de espera.
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.ensureCalls).toHaveLength(1);
    expect(h.openCalls).toHaveLength(0);
    expect(h.states()).toEqual(["connecting", "auth_required"]);

    await h.conn.connect({ value: "certa", remember: false });

    expect(h.conn.status.state).toBe("connected");
    expect(h.ensureCalls.map((c) => c.password)).toEqual(["errada", "certa"]);
  });

  it("stops the same way when the tunnel login is refused", async () => {
    const h = harness({
      open: () => {
        throw new SshError("auth_failed", "O túnel SSH encerrou antes de ficar pronto.", "Permission denied");
      },
    });
    h.vault.set(HOST, "errada", { remember: true });

    await h.conn.connect();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(h.conn.status).toMatchObject({
      state: "auth_required", message: "Senha recusada pelo servidor. Digite a senha novamente.",
    });
    expect(h.openCalls.map((c) => c.password)).toEqual(["errada"]);
    expect(h.ensureCalls).toHaveLength(1);
    expect(h.clients).toHaveLength(0);
    expect(h.vault.get(HOST)).toBeNull();
    expect(h.vault.isRemembered(HOST)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not retry from auth_required without a new password", async () => {
    const h = harness({
      ensure: (_n, opts) => {
        if (opts.password !== "certa") throw refused();
        return RESULT;
      },
    });
    h.vault.set(HOST, "errada", { remember: false });
    await h.conn.connect();
    const refusedStatus = h.conn.status;
    expect(refusedStatus).toMatchObject({ state: "auth_required", message: "Senha recusada pelo servidor. Digite a senha novamente." });
    const before = h.statuses.length;

    // Sem senha nova: nenhuma tentativa, nenhum ssh.exe; o aviso sai de novo para a tela pedir a senha.
    await h.conn.connect();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(h.ensureCalls).toHaveLength(1);
    expect(h.openCalls).toHaveLength(0);
    expect(h.conn.status).toEqual(refusedStatus);
    expect(h.statuses.slice(before)).toEqual([refusedStatus]);
    expect(vi.getTimerCount()).toBe(0);

    // Com senha nova, tenta como antes.
    await h.conn.connect({ value: "certa", remember: false });
    expect(h.ensureCalls.map((c) => c.password)).toEqual(["errada", "certa"]);
    expect(h.conn.status.state).toBe("connected");
  });

  it("does not retry from needs_password without a password", async () => {
    const h = harness({
      ensure: (_n, opts) => {
        if (opts.password === null) throw refused();
        return RESULT;
      },
    });
    await h.conn.connect();
    const askStatus = h.conn.status;
    expect(askStatus).toMatchObject({ state: "needs_password", message: "Digite a senha do servidor." });
    const before = h.statuses.length;

    await h.conn.connect();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(h.ensureCalls).toHaveLength(1);
    expect(h.openCalls).toHaveLength(0);
    expect(h.conn.status).toEqual(askStatus);
    expect(h.statuses.slice(before)).toEqual([askStatus]);
    expect(vi.getTimerCount()).toBe(0);

    // disconnect() + connect() é o recomeço explícito: de idle, a tentativa sem senha volta a valer.
    await h.conn.disconnect();
    await h.conn.connect();
    expect(h.ensureCalls.map((c) => c.password)).toEqual([null, null]);
    expect(h.conn.status.state).toBe("needs_password");

    await h.conn.connect({ value: "segredo", remember: false });
    expect(h.ensureCalls.map((c) => c.password)).toEqual([null, null, "segredo"]);
    expect(h.conn.status.state).toBe("connected");
  });

  it("stops after auth_failed during a reconnect", async () => {
    // A senha lembrada servia; depois da queda, o servidor passa a recusá-la (trocada no servidor, por exemplo).
    const onEnsure = harness({
      ensure: (n) => {
        if (n >= 1) throw refused();
        return RESULT;
      },
    });
    const onTunnel = harness({
      open: (n) => {
        if (n >= 1) throw new SshError("auth_failed", "O túnel SSH encerrou antes de ficar pronto.", "Permission denied");
      },
    });

    for (const h of [onEnsure, onTunnel]) {
      h.vault.set(HOST, "lembrada", { remember: true });
      await h.conn.connect();
      expect(h.conn.status.state).toBe("connected");
      h.tunnels[0]!.exit(255);
      await flush();
      await vi.advanceTimersByTimeAsync(100);

      expect(h.conn.status).toMatchObject({
        state: "auth_required", message: "Senha recusada pelo servidor. Digite a senha novamente.",
      });
      expect(h.vault.get(HOST)).toBeNull();
      expect(h.vault.isRemembered(HOST)).toBe(false);
    }
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onEnsure.ensureCalls.map((c) => c.password)).toEqual(["lembrada", "lembrada"]);
    expect(onEnsure.openCalls).toHaveLength(1);
    expect(onTunnel.ensureCalls).toHaveLength(2);
    expect(onTunnel.openCalls.map((c) => c.password)).toEqual(["lembrada", "lembrada"]);
    expect(onTunnel.clients).toHaveLength(1);
  });

  it("resumes with cursors after the tunnel drops", async () => {
    const h = harness();
    await h.conn.connect();
    const first = h.clients[0]!;
    // O cliente real atualiza o mapa a cada envelope recebido.
    first.cursors.set("agente-1", 42);
    first.cursors.set("agente-2", 7);

    h.tunnels[0]!.exit(255);
    await flush();

    expect(h.conn.status).toMatchObject({ state: "reconnecting", message: "Conexão perdida. Tentando reconectar…" });
    expect(h.conn.client).toBeNull();
    expect(first.closeCalls).toBe(1);

    await vi.advanceTimersByTimeAsync(100);

    expect(h.conn.status.state).toBe("connected");
    const second = h.clients[1]!;
    expect(second.cursors).toBe(first.cursors);
    expect(second.cursorsAtStart).toEqual([["agente-1", 42], ["agente-2", 7]]);
    expect(h.conn.client).toBe(second);
    expect(h.ensureCalls).toHaveLength(2);
    expect(h.states()).toEqual([
      "connecting", "tunneling", "connected", "reconnecting", "connecting", "tunneling", "connected",
    ]);
  });

  it("rereads port and token when the service restarted", async () => {
    const restarted: EnsureResult = { port: 42000, token: "tok-2", serviceVersion: "1.0.1", deferredUpdate: false };
    const h = harness({ ensure: (n) => (n === 0 ? RESULT : restarted) });
    await h.conn.connect();

    // O serviço reiniciou: o socket fecha e o túnel antigo aponta para uma porta morta.
    h.clients[0]!.drop();
    await flush();
    expect(h.conn.status.state).toBe("reconnecting");
    expect(h.tunnels[0]!.closeCalls).toBe(1);

    await vi.advanceTimersByTimeAsync(100);

    expect(h.conn.status).toMatchObject({ state: "connected", serviceVersion: "1.0.1" });
    expect(h.ensureCalls).toHaveLength(2);
    expect(h.openCalls.map((c) => c.remotePort)).toEqual([41000, 42000]);
    expect(h.clients.map((c) => c.token)).toEqual(["tok-1", "tok-2"]);
    expect(h.clients[1]!.url).toBe(`ws://127.0.0.1:${h.tunnels[1]!.localPort}/`);
  });

  it("reports host_key_changed and unsupported without retrying", async () => {
    const hostKeyError = () =>
      new SshError("host_key_changed", "ssh failed (host_key_changed, code 255)", "REMOTE HOST IDENTIFICATION HAS CHANGED");
    const hostKey = harness({ ensure: () => { throw hostKeyError(); } });
    const hostKeyOnTunnel = harness({ open: () => { throw hostKeyError(); } });
    const unsupported = harness({
      ensure: () => { throw new InstallError("unsupported", "Este servidor não é compatível: arquitetura mips", "log"); },
    });

    await hostKey.conn.connect();
    await hostKeyOnTunnel.conn.connect();
    await unsupported.conn.connect();
    await vi.advanceTimersByTimeAsync(10_000);

    const changed = { state: "host_key_changed", message: "A identidade do servidor mudou. Confirme antes de continuar." };
    expect(hostKey.conn.status).toMatchObject(changed);
    expect(hostKeyOnTunnel.conn.status).toMatchObject(changed);
    expect(unsupported.conn.status).toMatchObject({
      state: "unsupported", message: "Este servidor não é compatível: arquitetura mips",
    });
    expect(vi.getTimerCount()).toBe(0);
    expect([hostKey, hostKeyOnTunnel, unsupported].map((h) => h.ensureCalls.length)).toEqual([1, 1, 1]);
    expect([hostKey, hostKeyOnTunnel, unsupported].map((h) => h.openCalls.length)).toEqual([0, 1, 0]);
    expect(hostKeyOnTunnel.clients).toHaveLength(0);
  });

  it("disconnect cancels pending reconnects", async () => {
    const h = harness();
    await h.conn.connect();
    h.tunnels[0]!.exit(255);
    await flush();
    expect(h.conn.status.state).toBe("reconnecting");
    expect(vi.getTimerCount()).toBe(1);

    await h.conn.disconnect();

    expect(h.conn.status).toMatchObject({ state: "idle", message: null });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.ensureCalls).toHaveLength(1);
    expect(h.conn.client).toBeNull();

    // Conectado: o disconnect fecha cliente e túnel, e essa queda provocada não reconecta.
    await h.conn.connect();
    expect(h.conn.status.state).toBe("connected");
    await h.conn.disconnect();
    await h.conn.disconnect();
    await flush();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.clients[1]!.closeCalls).toBe(1);
    expect(h.tunnels[1]!.closeCalls).toBe(1);
    expect(h.ensureCalls).toHaveLength(2);
    expect(h.conn.status.state).toBe("idle");
    expect(h.states().slice(-2)).toEqual(["connected", "idle"]);
  });

  it("retries an unreachable server with the backoff and connects when it comes back", async () => {
    const failures = [
      new SshError("unreachable", "ssh failed (unreachable, code 255): Connection timed out", "Connection timed out"),
      new SshError("timeout", "ssh timed out", ""),
      new SshError("unreachable", "ssh failed (unreachable, code 255): No route to host", "No route to host"),
      new SshError("unreachable", "ssh failed (unreachable, code 255): No route to host", "No route to host"),
    ];
    const h = harness({
      backoffMs: [100, 200],
      ensure: (n) => {
        if (n < failures.length) throw failures[n]!;
        return RESULT;
      },
    });
    const unreachable = { state: "reconnecting", message: "Servidor inacessível. Tentando novamente…" };

    await h.conn.connect();

    expect(h.conn.status).toMatchObject(unreachable);
    expect(h.ensureCalls).toHaveLength(1);
    // 100, 200 e depois o último valor de novo.
    for (const [wait, calls] of [[99, 1], [1, 2], [199, 2], [1, 3], [199, 3], [1, 4], [199, 4], [1, 5]] as const) {
      await vi.advanceTimersByTimeAsync(wait);
      expect(h.ensureCalls).toHaveLength(calls);
      if (calls < 5) expect(h.conn.status).toMatchObject(unreachable);
    }
    expect(h.conn.status).toEqual({ state: "connected", message: null, deferredUpdate: false, serviceVersion: "1.0.0" });
    expect(h.openCalls).toHaveLength(1);
  });

  it("keeps growing the backoff when the service drops right after connecting", async () => {
    const h = harness({ backoffMs: [100, 200, 500] });
    await h.conn.connect();

    // O serviço aceita o hello e cai logo em seguida (crash loop): a espera continua crescendo.
    for (const [i, delay] of [100, 200, 500, 500].entries()) {
      h.clients[i]!.drop();
      await flush();
      expect(h.conn.status.state).toBe("reconnecting");
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(h.ensureCalls).toHaveLength(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(h.ensureCalls).toHaveLength(i + 2);
      expect(h.conn.status.state).toBe("connected");
    }
  });

  it("restarts the backoff after a connection that stayed up", async () => {
    const h = harness({ backoffMs: [100, 200, 500] });
    await h.conn.connect();
    // Duas quedas logo depois de conectar: a próxima espera já é 500.
    h.clients[0]!.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(100);
    h.clients[1]!.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(200);
    expect(h.ensureCalls).toHaveLength(3);
    expect(h.conn.status.state).toBe("connected");

    // De pé por menos que o último passo da espera: a progressão continua.
    await vi.advanceTimersByTimeAsync(499);
    h.clients[2]!.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(499);
    expect(h.ensureCalls).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.ensureCalls).toHaveLength(4);
    expect(h.conn.status.state).toBe("connected");

    // De pé pelo último passo inteiro: a próxima queda volta a esperar o primeiro passo.
    await vi.advanceTimersByTimeAsync(500);
    h.clients[3]!.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(99);
    expect(h.ensureCalls).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.ensureCalls).toHaveLength(5);
    expect(h.conn.status.state).toBe("connected");
  });

  it("treats too many authentication failures as terminal and keeps the password", async () => {
    // As chaves do ssh-agent esgotaram o MaxAuthTries antes da senha: cada nova tentativa seria mais uma falha de
    // login no servidor compartilhado (fail2ban), e a senha, que nem foi testada, continua no cofre.
    const exhausted = () => new SshError("auth_exhausted", "Falha na conexão SSH com o servidor.",
      "Received disconnect from 203.0.113.5 port 22:2: Too many authentication failures");
    const onEnsure = harness({ ensure: () => { throw exhausted(); } });
    const onTunnel = harness({ open: () => { throw exhausted(); } });
    const message =
      "O servidor encerrou o login: tentativas de autenticação demais (verifique as chaves carregadas no ssh-agent).";

    for (const h of [onEnsure, onTunnel]) {
      h.vault.set(HOST, "lembrada", { remember: true });
      await h.conn.connect();
      expect(h.conn.status).toMatchObject({ state: "error", message });
      expect(h.vault.get(HOST)).toBe("lembrada");
      expect(h.vault.isRemembered(HOST)).toBe(true);
    }
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(onEnsure.ensureCalls.map((c) => c.password)).toEqual(["lembrada"]);
    expect(onEnsure.openCalls).toHaveLength(0);
    expect(onEnsure.states()).toEqual(["connecting", "error"]);
    expect(onTunnel.ensureCalls).toHaveLength(1);
    expect(onTunnel.openCalls.map((c) => c.password)).toEqual(["lembrada"]);
    expect(onTunnel.clients).toHaveLength(0);
    expect(onTunnel.states()).toEqual(["connecting", "tunneling", "error"]);
  });

  it("treats install_failed as terminal", async () => {
    const h = harness({
      ensure: () => {
        throw new InstallError("install_failed", "A instalação do serviço falhou: npm ci falhou", "npm ERR! detalhe do log");
      },
    });

    await h.conn.connect();

    expect(h.conn.status).toEqual({
      state: "error", message: "A instalação do serviço falhou: npm ci falhou", deferredUpdate: false, serviceVersion: null,
    });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.ensureCalls).toHaveLength(1);
    expect(h.openCalls).toHaveLength(0);
    expect(h.states()).toEqual(["connecting", "error"]);
  });

  it("notifies onClient before awaiting connect", async () => {
    const h = harness({
      client: (c) => {
        // Como o ServiceClient real: o resync sai durante o connect(), antes de ele resolver.
        c.emit("resync", "agente-1");
        c.welcome();
      },
    });
    const seen: Array<{ client: ServiceClient; connectCalls: number; state: HostState }> = [];
    const resyncs: string[] = [];
    h.conn.onClient((client) => {
      seen.push({ client, connectCalls: (client as unknown as FakeClient).connectCalls, state: h.conn.status.state });
      client.on("resync", (agentId) => resyncs.push(agentId));
    });

    await h.conn.connect();

    expect(seen).toHaveLength(1);
    expect(seen[0]!.client).toBe(h.clients[0]);
    expect(seen[0]!.connectCalls).toBe(0);
    expect(seen[0]!.state).toBe("tunneling");
    expect(resyncs).toEqual(["agente-1"]);

    // A cada reconexão, o cliente novo, também antes do connect().
    h.clients[0]!.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(100);
    expect(h.conn.status.state).toBe("connected");
    expect(seen).toHaveLength(2);
    expect(seen[1]!.client).toBe(h.clients[1]);
    expect(seen[1]!.connectCalls).toBe(0);
    expect(resyncs).toEqual(["agente-1", "agente-1"]);
  });

  it("closes the tunnel when the client fails to connect", async () => {
    const h = harness({
      client: (c, n) => {
        if (n === 0) c.refuse(new ServiceRequestError("protocol_mismatch", "Versão do protocolo incompatível."));
        else c.welcome();
      },
    });

    await h.conn.connect();

    expect(h.conn.status).toMatchObject({ state: "reconnecting", message: "Conexão perdida. Tentando reconectar…" });
    expect(h.tunnels[0]!.closeCalls).toBe(1);
    expect(h.clients[0]!.closeCalls).toBe(1);
    expect(h.conn.client).toBeNull();

    await vi.advanceTimersByTimeAsync(100);

    expect(h.conn.status.state).toBe("connected");
    expect(h.ensureCalls).toHaveLength(2);
    expect(h.tunnels[1]!.closeCalls).toBe(0);
    expect(h.conn.client).toBe(h.clients[1]);
  });

  it("stores the password with remember only when asked", async () => {
    const h = harness();

    await h.conn.connect({ value: "na-memoria", remember: false });

    expect(h.vault.get(HOST)).toBe("na-memoria");
    expect(h.vault.isRemembered(HOST)).toBe(false);
    expect(existsSync(h.vaultFile)).toBe(false);
    expect(h.ensureCalls.map((c) => c.password)).toEqual(["na-memoria"]);
    expect(h.openCalls.map((c) => c.password)).toEqual(["na-memoria"]);
    await h.conn.disconnect();

    await h.conn.connect({ value: "lembrada", remember: true });

    expect(h.vault.isRemembered(HOST)).toBe(true);
    expect(readFileSync(h.vaultFile, "utf8")).not.toContain("lembrada");
    expect(new PasswordVault({ file: h.vaultFile, cipher: reversingCipher() }).get(HOST)).toBe("lembrada");

    // Conectado (ocupado): não abre outra tentativa, mas guarda a senha para a próxima.
    await h.conn.connect({ value: "nova", remember: false });
    expect(h.ensureCalls).toHaveLength(2);
    expect(h.vault.get(HOST)).toBe("nova");
    expect(h.vault.isRemembered(HOST)).toBe(false);
    h.tunnels[1]!.exit();
    await flush();
    await vi.advanceTimersByTimeAsync(100);
    expect(h.ensureCalls.map((c) => c.password)).toEqual(["na-memoria", "lembrada", "nova"]);
    expect(h.conn.status.state).toBe("connected");
    expect(JSON.stringify(h.statuses)).not.toMatch(/na-memoria|lembrada|nova|tok-1/);
  });

  it("a drop reported by both the tunnel and the client reconnects once", async () => {
    const h = harness();
    await h.conn.connect();

    // O ssh.exe cai primeiro: só ele já conta a queda e fecha a outra metade; o aviso do socket chega depois.
    h.tunnels[0]!.exit(255);
    await flush();
    expect(h.conn.status.state).toBe("reconnecting");
    expect(h.clients[0]!.closeCalls).toBe(1);
    h.clients[0]!.emit("closed", "código 1006");
    await flush();

    expect(h.states().filter((s) => s === "reconnecting")).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.conn.status.state).toBe("connected");
    expect(h.ensureCalls).toHaveLength(2);
    expect(h.tunnels).toHaveLength(2);
    expect(h.clients).toHaveLength(2);

    // Um aviso atrasado da conexão antiga não mexe na nova.
    h.clients[0]!.emit("closed", "atrasado");
    await flush();
    expect(h.conn.status.state).toBe("connected");
    expect(vi.getTimerCount()).toBe(0);

    // Na ordem inversa (o socket primeiro, depois o ssh.exe), também uma reconexão só.
    h.clients[1]!.drop();
    expect(h.conn.status.state).toBe("reconnecting");
    expect(h.tunnels[1]!.closeCalls).toBe(1);
    h.tunnels[1]!.exit(255);
    await flush();
    expect(h.states().filter((s) => s === "reconnecting")).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.ensureCalls).toHaveLength(3);
    expect(h.conn.status.state).toBe("connected");
  });

  it("shows installing while ensure installs or starts the service, and keeps deferredUpdate", async () => {
    const steps: InstallStep[][] = [["checking", "installing"], ["checking", "starting"], ["checking", "uploading"], ["checking"]];
    const h = harness({
      ensure: (n, opts) => {
        for (const step of steps[n]!) opts.onStep?.(step);
        return n === 3 ? { ...RESULT, serviceVersion: "0.9.0", deferredUpdate: true } : RESULT;
      },
    });

    const perAttempt: HostState[][] = [];
    for (let i = 0; i < 4; i++) {
      const from = h.statuses.length;
      await h.conn.connect();
      perAttempt.push(h.states().slice(from));
      await h.conn.disconnect();
    }

    const installing: HostState[] = ["connecting", "installing", "tunneling", "connected"];
    expect(perAttempt).toEqual([installing, installing, installing, ["connecting", "tunneling", "connected"]]);
    expect(h.conn.status).toEqual({ state: "idle", message: null, deferredUpdate: true, serviceVersion: "0.9.0" });
    expect(h.statuses.find((s) => s.deferredUpdate)).toEqual({
      state: "tunneling", message: null, deferredUpdate: true, serviceVersion: "0.9.0",
    });
  });

  it("forgets a refused password even after a cancel, but keeps one typed meanwhile", async () => {
    // A tentativa cancelada ainda descobre que a senha está errada: ela não é usada de novo.
    const gate = deferred<EnsureResult>();
    const a = harness({ ensure: (n) => (n === 0 ? gate.promise : RESULT) });
    a.vault.set(HOST, "errada", { remember: true });
    const cancelled = a.conn.connect();
    await flush();
    await a.conn.disconnect();
    gate.reject(refused());
    await cancelled;
    await flush();
    expect(a.vault.get(HOST)).toBeNull();
    expect(a.vault.isRemembered(HOST)).toBe(false);
    expect(a.conn.status).toMatchObject({ state: "idle", message: null });
    expect(a.ensureCalls).toHaveLength(1);

    // Uma senha digitada enquanto a tentativa com a errada corria ainda não foi testada: fica no cofre.
    // De auth_required, um connect() sem senha não a tenta; o recomeço explícito (disconnect + connect) sim.
    const slow = deferred<EnsureResult>();
    const b = harness({ ensure: (n) => (n === 0 ? slow.promise : RESULT) });
    b.vault.set(HOST, "errada", { remember: false });
    const first = b.conn.connect();
    await flush();
    await b.conn.connect({ value: "nova", remember: false });
    slow.reject(refused());
    await first;
    expect(b.conn.status.state).toBe("auth_required");
    expect(b.vault.get(HOST)).toBe("nova");
    await b.conn.connect();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(b.ensureCalls).toHaveLength(1);
    expect(b.conn.status.state).toBe("auth_required");
    await b.conn.disconnect();
    await b.conn.connect();
    expect(b.ensureCalls.map((c) => c.password)).toEqual(["errada", "nova"]);
    expect(b.conn.status.state).toBe("connected");
  });

  it("counts a tunnel that dies during the hello as one failed attempt", async () => {
    const h = harness({ client: (c, n) => (n === 0 ? undefined : c.welcome()) });
    const connecting = h.conn.connect();
    await flush();
    expect(h.clients).toHaveLength(1);

    // O ssh.exe cai durante o hello, e o welcome ainda chega depois.
    h.tunnels[0]!.exit(255);
    await flush();
    h.clients[0]!.welcome();
    await connecting;
    await flush();

    expect(h.conn.status).toMatchObject({ state: "reconnecting", message: "Conexão perdida. Tentando reconectar…" });
    expect(h.conn.client).toBeNull();
    expect(h.clients[0]!.closeCalls).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.conn.status.state).toBe("connected");
    expect(h.ensureCalls).toHaveLength(2);
    expect(h.states().filter((s) => s === "reconnecting")).toHaveLength(1);
  });

  it("never rejects from connect, even when the vault fails", async () => {
    const h = harness({
      ensure: () => {
        throw new SshError("auth_failed", "ssh failed (auth_failed, code 255)", "Permission denied");
      },
    });
    vi.spyOn(h.vault, "set").mockImplementation(() => {
      throw new Error("disco cheio");
    });
    vi.spyOn(h.vault, "get").mockReturnValue("errada");
    vi.spyOn(h.vault, "invalidate").mockImplementation(() => {
      throw new Error("disco cheio");
    });

    await expect(h.conn.connect({ value: "errada", remember: true })).resolves.toBeUndefined();

    expect(h.conn.status).toMatchObject({ state: "auth_required" });
    expect(h.vault.invalidate).toHaveBeenCalledWith(HOST);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries the other failures with a fixed pt-BR message per class", async () => {
    const lost = "Conexão perdida. Tentando reconectar…";
    const cases: Array<{ scripts: Scripts; message: string }> = [
      {
        scripts: { open: () => { throw new SshError("timeout", "O túnel SSH não ficou pronto a tempo.", "stderr-secreto"); } },
        message: "Servidor inacessível. Tentando novamente…",
      },
      {
        scripts: { ensure: () => { throw new SshError("other", "ssh failed (other, code 255): kex", "stderr-secreto"); } },
        message: lost,
      },
      {
        scripts: { ensure: () => { throw new InstallError("start_failed", "O serviço não iniciou no servidor.", "stderr-secreto"); } },
        message: "O serviço não iniciou no servidor. Tentando novamente…",
      },
      { scripts: { client: (c) => c.refuse(new ServiceRequestError("unauthorized", "Token inválido.")) }, message: lost },
      { scripts: { client: (c) => c.refuse(new ServiceRequestError("timeout", "O serviço não respondeu.")) }, message: lost },
      { scripts: { ensure: () => { throw new Error("ENOENT: stderr-secreto"); } }, message: lost },
    ];

    for (const { scripts, message } of cases) {
      const h = harness(scripts);
      await h.conn.connect();
      expect(h.conn.status).toMatchObject({ state: "reconnecting", message });
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(h.ensureCalls).toHaveLength(2);
      expect(JSON.stringify(h.statuses)).not.toContain("secreto");
      await h.conn.disconnect();
    }
  });

  it("disconnect cancels an attempt in flight and closes what it opened", async () => {
    // Durante o ensure: quando ele termina, a tentativa para sem mexer no estado.
    const ensureGate = deferred<EnsureResult>();
    const a = harness({ ensure: () => ensureGate.promise });
    const connectingA = a.conn.connect();
    await flush();
    expect(a.conn.status.state).toBe("connecting");
    await a.conn.disconnect();
    expect(a.conn.status.state).toBe("idle");
    ensureGate.resolve(RESULT);
    await connectingA;
    await flush();
    expect(a.openCalls).toHaveLength(0);
    expect(a.states()).toEqual(["connecting", "idle"]);

    // Durante a abertura do túnel: o disconnect espera a abertura e o ssh.exe é fechado antes de ele resolver.
    const openGate = deferred();
    const b = harness({ open: () => openGate.promise });
    const connectingB = b.conn.connect();
    await flush();
    expect(b.conn.status.state).toBe("tunneling");
    let disconnected = false;
    const leaving = b.conn.disconnect().then(() => {
      disconnected = true;
    });
    await flush();
    expect(b.conn.status.state).toBe("idle");
    expect(disconnected).toBe(false);
    openGate.resolve();
    await leaving;
    expect(b.tunnels[0]!.closeCalls).toBe(1);
    expect(b.clients).toHaveLength(0);
    await connectingB;
    expect(b.states()).toEqual(["connecting", "tunneling", "idle"]);

    // Durante o hello: cliente e túnel fecham na hora.
    const c = harness({ client: () => {} });
    const connectingC = c.conn.connect();
    await flush();
    expect(c.clients).toHaveLength(1);
    await c.conn.disconnect();
    expect(c.clients[0]!.closeCalls).toBe(1);
    expect(c.tunnels[0]!.closeCalls).toBe(1);
    await connectingC;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(c.conn.status.state).toBe("idle");
    expect(c.ensureCalls).toHaveLength(1);
    expect(c.states()).toEqual(["connecting", "tunneling", "idle"]);
  });

  it("runs one attempt at a time", async () => {
    // Um connect durante outro não abre uma segunda tentativa.
    const gate = deferred<EnsureResult>();
    const busy = harness({ ensure: (n) => (n === 0 ? gate.promise : RESULT) });
    const first = busy.conn.connect();
    await busy.conn.connect();
    expect(busy.ensureCalls).toHaveLength(1);
    gate.resolve(RESULT);
    await first;
    expect(busy.conn.status.state).toBe("connected");
    expect(busy.ensureCalls).toHaveLength(1);
    await busy.conn.disconnect();

    // Em reconnecting, connect tenta na hora e a espera agendada some.
    const retrying = harness({
      backoffMs: [60_000],
      ensure: (n) => {
        if (n === 0) throw new SshError("unreachable", "ssh failed", "");
        return RESULT;
      },
    });
    await retrying.conn.connect();
    expect(retrying.conn.status.state).toBe("reconnecting");
    expect(vi.getTimerCount()).toBe(1);
    await retrying.conn.connect();
    expect(retrying.conn.status.state).toBe("connected");
    expect(retrying.ensureCalls).toHaveLength(2);
    // Sobra só o timer de estabilidade da sessão nova; o da reconexão foi cancelado.
    expect(vi.getTimerCount()).toBe(1);

    // Depois de um disconnect no meio do ensure, a tentativa nova espera a cancelada terminar.
    const slow = deferred<EnsureResult>();
    const serial = harness({ ensure: (n) => (n === 0 ? slow.promise : RESULT) });
    const cancelled = serial.conn.connect();
    await flush();
    await serial.conn.disconnect();
    const fresh = serial.conn.connect();
    await flush();
    expect(serial.conn.status.state).toBe("connecting");
    expect(serial.ensureCalls).toHaveLength(1);
    slow.resolve(RESULT);
    await Promise.all([cancelled, fresh]);
    expect(serial.ensureCalls).toHaveLength(2);
    expect(serial.openCalls).toHaveLength(1);
    expect(serial.conn.status.state).toBe("connected");
  });

  it("isolates listeners and hands out copies of the status", async () => {
    const h = harness();
    const after: HostState[] = [];
    const unsubscribed: HostState[] = [];
    const clientsSeen: ServiceClient[] = [];
    const clientsUnsubscribed: ServiceClient[] = [];
    h.conn.onStatus(() => {
      throw new Error("ouvinte com defeito");
    });
    h.conn.onStatus((s) => {
      s.state = "error";
      s.message = "mexido";
    });
    h.conn.onStatus((s) => after.push(s.state));
    const offStatus = h.conn.onStatus((s) => unsubscribed.push(s.state));
    h.conn.onClient(() => {
      throw new Error("ouvinte de cliente com defeito");
    });
    h.conn.onClient((c) => clientsSeen.push(c));
    const offClient = h.conn.onClient((c) => clientsUnsubscribed.push(c));

    await h.conn.connect();

    expect(h.conn.status.state).toBe("connected");
    expect(after).toEqual(["connecting", "tunneling", "connected"]);
    expect(h.states()).toEqual(["connecting", "tunneling", "connected"]);
    expect(clientsSeen).toEqual([h.clients[0]]);
    const snapshot = h.conn.status;
    snapshot.state = "idle";
    snapshot.message = "mexido";
    expect(h.conn.status).toEqual({ state: "connected", message: null, deferredUpdate: false, serviceVersion: "1.0.0" });

    offStatus();
    offClient();
    h.tunnels[0]!.exit();
    await flush();
    await vi.advanceTimersByTimeAsync(100);
    expect(h.conn.status.state).toBe("connected");
    expect(unsubscribed).toEqual(["connecting", "tunneling", "connected"]);
    expect(clientsUnsubscribed).toEqual([h.clients[0]]);
    expect(clientsSeen).toEqual([h.clients[0], h.clients[1]]);
  });

  it("delivers status changes in order when a listener reacts to one", async () => {
    const h = harness();
    const later: HostState[] = [];
    h.conn.onStatus((s) => {
      if (s.state === "connected") void h.conn.disconnect();
    });
    h.conn.onStatus((s) => later.push(s.state));

    await h.conn.connect();
    await flush();

    expect(h.conn.status.state).toBe("idle");
    expect(later).toEqual(["connecting", "tunneling", "connected", "idle"]);
    expect(h.clients[0]!.closeCalls).toBe(1);
    expect(h.tunnels[0]!.closeCalls).toBe(1);
  });

  it("exposes the public API from index", async () => {
    const api = await import("../src/index.js");
    const names = [
      "listSshHosts", "parseSshConfig", "installAskpass", "defaultAskpassDir", "assertAsciiPath", "ASKPASS_SCRIPT",
      "createSshExec", "classifySshError", "SshError", "PasswordVault", "buildServiceBundle", "NODE_VERSION",
      "parseStatusOutput", "readRemoteScript", "ensureService", "InstallError", "openTunnel", "findFreePort",
      "waitForPort", "ServiceClient", "ServiceRequestError", "HostConnection",
    ];
    for (const name of names) expect(api, name).toHaveProperty(name);
    expect(api.HostConnection).toBe(HostConnection);
    // Os tipos públicos também saem pelo index: o typecheck do pacote (que inclui test/) falha se faltar um.
    type PublicTypes = [
      Api.HostState, Api.HostStatus, Api.HostConnectionDeps, Api.SshHostEntry, Api.SshErrorKind, Api.SshExec,
      Api.SshExecDeps, Api.SshRunOpts, Api.SpawnFn, Api.Cipher, Api.ServiceBundle, Api.RemoteStatus, Api.InstallStep,
      Api.EnsureResult, Api.Tunnel, Api.ServiceClientEvents,
    ];
    const typed: PublicTypes | null = null;
    expect(typed).toBeNull();
  });
});
