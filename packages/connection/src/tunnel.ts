import type { ChildProcess } from "node:child_process";
import net from "node:net";
import { classifySshError, SshError, type SshExec } from "./sshExec.js";

const RETRY_MS = 100;
const STDERR_LIMIT = 64 * 1024;

export function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Não foi possível obter uma porta livre."));
        return;
      }
      const port = addr.port;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

export function waitForPort(port: number, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    let timer: NodeJS.Timeout | null = null;
    let socket: net.Socket | null = null;
    let done = false;

    const cleanup = () => {
      done = true;
      if (timer) clearTimeout(timer);
      timer = null;
      socket?.destroy();
      socket = null;
      signal?.removeEventListener("abort", onAbort);
    };
    const finish = (err?: Error) => {
      if (done) return;
      cleanup();
      if (err) reject(err);
      else resolve();
    };
    const onAbort = () => finish(new Error("aborted"));

    const attempt = () => {
      timer = null;
      if (done) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        finish(new Error("timeout"));
        return;
      }
      const s = net.connect({ host: "127.0.0.1", port });
      socket = s;
      // Bound this attempt by the remaining time.
      timer = setTimeout(() => {
        s.destroy();
        finish(new Error("timeout"));
      }, remaining);
      s.once("connect", () => finish());
      s.once("error", () => {
        if (done || socket !== s) return;
        s.destroy();
        socket = null;
        if (timer) clearTimeout(timer);
        const wait = Math.min(RETRY_MS, Math.max(0, deadline - Date.now()));
        timer = setTimeout(attempt, wait);
      });
    };

    if (signal?.aborted) {
      finish(new Error("aborted"));
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    attempt();
  });
}

export interface Tunnel {
  localPort: number;
  process: ChildProcess;
  close(): void;
  exited: Promise<{ code: number | null; stderr: string }>;
}

export async function openTunnel(opts: {
  exec: SshExec;
  host: string;
  remotePort: number;
  password: string | null;
  readyTimeoutMs?: number;
}): Promise<Tunnel> {
  const localPort = await findFreePort();
  const child = opts.exec.spawnTunnel(opts.host, localPort, opts.remotePort, { password: opts.password });

  let stderr = "";
  let spawnFailed = false;
  let settled = false;
  let resolveExited!: (v: { code: number | null; stderr: string }) => void;
  const exited = new Promise<{ code: number | null; stderr: string }>((r) => (resolveExited = r));
  const settle = (code: number | null) => {
    if (settled) return;
    settled = true;
    resolveExited({ code, stderr });
  };

  child.on("error", (err) => {
    spawnFailed = true;
    stderr += `\n${err.message}`;
    settle(null);
  });
  child.on("close", (code) => settle(code));
  child.stdout?.resume();
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderr += chunk;
    if (stderr.length > STDERR_LIMIT) stderr = stderr.slice(-STDERR_LIMIT);
  });

  const kill = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  };

  const abort = new AbortController();
  let ok = false;
  try {
    const exitedFirst = exited.then(() => "exited" as const);
    const ready = waitForPort(localPort, opts.readyTimeoutMs ?? 10_000, abort.signal).then(
      () => "ready" as const,
      (err: Error) => {
        if (abort.signal.aborted) return "aborted" as const;
        throw err;
      },
    );
    let outcome: "ready" | "exited" | "aborted";
    try {
      outcome = await Promise.race([ready, exitedFirst]);
    } catch {
      throw new SshError("timeout", "O túnel SSH não ficou pronto a tempo.", stderr);
    } finally {
      abort.abort();
    }
    if (outcome !== "ready") {
      if (spawnFailed) throw new SshError("other", "Não foi possível iniciar o ssh.exe.", stderr);
      throw new SshError(classifySshError(stderr), "O túnel SSH encerrou antes de ficar pronto.", stderr);
    }
    ok = true;
    return { localPort, process: child, close: kill, exited };
  } finally {
    if (!ok) kill();
  }
}
