import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";

export type SshErrorKind = "auth_failed" | "auth_exhausted" | "host_key_changed" | "unreachable" | "timeout" | "other";

export class SshError extends Error {
  constructor(
    public kind: SshErrorKind,
    message: string,
    public stderr: string,
  ) {
    super(message);
    this.name = "SshError";
  }
}

export type SpawnFn = typeof import("node:child_process").spawn;

export interface SshExecDeps {
  sshExe: string;
  knownHostsFile: string;
  askpassCmd: string;
  /** O Node (ou o Electron) que roda o askpass.js; vai pelo ambiente, onde um caminho com acento chega inteiro. */
  askpassNodeExe: string;
  spawn?: SpawnFn;
}

export interface SshRunOpts {
  password: string | null;
  stdin?: NodeJS.ReadableStream | Buffer | string;
  timeoutMs?: number;
}

export interface SshExec {
  baseArgs(): string[];
  run(host: string, command: string, opts: SshRunOpts): Promise<{ code: number; stdout: string; stderr: string }>;
  runChecked(...args: Parameters<SshExec["run"]>): Promise<{ stdout: string; stderr: string }>;
  spawnTunnel(host: string, localPort: number, remotePort: number, opts: { password: string | null }): ChildProcess;
}

const DEFAULT_TIMEOUT_MS = 120_000;

export function classifySshError(stderr: string): SshErrorKind {
  // Chaves do ssh-agent esgotaram o MaxAuthTries do servidor antes da senha: não é a senha que está errada.
  if (/Too many authentication failures/i.test(stderr)) return "auth_exhausted";
  if (/Permission denied/i.test(stderr)) return "auth_failed";
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(stderr)) return "host_key_changed";
  if (
    /Could not resolve hostname|Connection refused|Connection timed out|No route to host|Network is unreachable|Connection closed by/i.test(
      stderr,
    )
  )
    return "unreachable";
  return "other";
}

/** O host vai ao ssh.exe como argumento: vazio, começando com "-" (viraria opção, como -oProxyCommand=...) ou com
 *  outro caractere, ele é recusado antes de qualquer processo. */
const HOST_RE = /^[A-Za-z0-9._@:%\[\]-]+$/;
function invalidHost(host: string): boolean {
  return host === "" || host.startsWith("-") || !HOST_RE.test(host);
}
const invalidHostError = (): SshError => new SshError("other", "Nome de servidor inválido.", "");

function excerpt(stderr: string): string {
  const s = stderr.trim().replace(/\s+/g, " ");
  return s.length > 200 ? s.slice(0, 200) + "…" : s;
}

export function createSshExec(deps: SshExecDeps): SshExec {
  const doSpawn: SpawnFn = deps.spawn ?? nodeSpawn;

  const baseArgs = (): string[] => [
    "-o", "NumberOfPasswordPrompts=1",
    // Askpass safety precondition: no keyboard-interactive (server-controlled prompt text).
    "-o", "PreferredAuthentications=publickey,password",
    "-o", "KbdInteractiveAuthentication=no",
    "-o", "ConnectTimeout=15",
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=3",
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", `UserKnownHostsFile="${deps.knownHostsFile.replaceAll("\\", "/")}"`,
  ];

  // Sem senha, o login por senha fica desligado: o auxiliar sairia com código 1, o OpenSSH mandaria uma senha
  // vazia e o sshd registraria "Failed password" (o que o fail2ban conta). O stderr continua "Permission denied".
  const authArgs = (password: string | null): string[] => (password === null ? ["-o", "PasswordAuthentication=no"] : []);

  const buildEnv = (password: string | null): NodeJS.ProcessEnv => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.ESCRITORIO_SSH_PW;
    env.SSH_ASKPASS = deps.askpassCmd;
    env.SSH_ASKPASS_REQUIRE = "force";
    env.DISPLAY = "localhost:0";
    env.ESCRITORIO_ASKPASS_NODE = deps.askpassNodeExe;
    if (password !== null) env.ESCRITORIO_SSH_PW = password;
    return env;
  };

  const run: SshExec["run"] = (host, command, opts) =>
    new Promise((resolve, reject) => {
      if (invalidHost(host)) {
        reject(invalidHostError());
        return;
      }
      const child = doSpawn(deps.sshExe, [...baseArgs(), ...authArgs(opts.password), host, command], {
        env: buildEnv(opts.password),
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      let stdout = "";
      let stderr = "";
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const timer = setTimeout(() => {
        done(() => {
          child.kill();
          reject(new SshError("timeout", "ssh timed out", stderr));
        });
      }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);

      child.stdout?.on("data", (d) => (stdout += d.toString("utf8")));
      child.stderr?.on("data", (d) => (stderr += d.toString("utf8")));
      child.on("error", (e) => done(() => reject(new SshError("other", `failed to start ssh: ${e.message}`, stderr))));
      child.on("close", (code) => done(() => resolve({ code: code ?? -1, stdout, stderr })));

      const stdin = child.stdin;
      if (stdin) {
        stdin.on("error", () => {});
        const input = opts.stdin;
        if (input === undefined) stdin.end();
        else if (typeof input === "string" || Buffer.isBuffer(input)) stdin.end(input);
        else input.pipe(stdin);
      }
    });

  const runChecked: SshExec["runChecked"] = async (...args) => {
    const r = await run(...args);
    if (r.code !== 0) {
      const kind = classifySshError(r.stderr);
      throw new SshError(kind, `ssh failed (${kind}, code ${r.code}): ${excerpt(r.stderr)}`, r.stderr);
    }
    return { stdout: r.stdout, stderr: r.stderr };
  };

  const spawnTunnel: SshExec["spawnTunnel"] = (host, localPort, remotePort, opts) => {
    if (invalidHost(host)) throw invalidHostError();
    return doSpawn(
      deps.sshExe,
      [
        ...baseArgs(),
        ...authArgs(opts.password),
        "-o", "ExitOnForwardFailure=yes",
        "-N",
        "-L", `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`,
        host,
      ],
      { env: buildEnv(opts.password), stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
  };

  return { baseArgs, run, runChecked, spawnTunnel };
}
