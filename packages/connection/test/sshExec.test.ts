import { describe, it, expect, vi, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";
import { createSshExec, classifySshError, SshError, type SpawnFn } from "../src/sshExec.js";

interface Call { file: string; args: string[]; options: any }
class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  killed = false;
  stdinData = "";
  constructor() {
    super();
    this.stdin.on("data", (d) => (this.stdinData += d.toString()));
  }
  kill() {
    this.killed = true;
    return true;
  }
  finish(code: number, out = "", err = "") {
    this.stdout.end(out);
    this.stderr.end(err);
    setImmediate(() => this.emit("close", code, null));
  }
}

function setup(script?: (c: FakeChild) => void) {
  const calls: Call[] = [];
  const children: FakeChild[] = [];
  const spawn = ((file: string, args: string[], options: any) => {
    calls.push({ file, args, options });
    const c = new FakeChild();
    children.push(c);
    script?.(c);
    return c;
  }) as unknown as SpawnFn;
  const exec = createSshExec({
    sshExe: "C:\\ssh.exe",
    knownHostsFile: "C:\\Users\\A B\\kh\\known_hosts",
    askpassCmd: "C:\\ask\\askpass.cmd",
    askpassNodeExe: "C:\\Users\\Teste Claudião\\app\\electron.exe",
    spawn,
  });
  return { exec, calls, children };
}

afterEach(() => vi.useRealTimers());

describe("sshExec", () => {
  it("passes the hardened options and the host last", async () => {
    const { exec, calls } = setup((c) => c.finish(0, "ok"));
    await exec.run("meuhost", "echo hi", { password: null });
    expect(calls[0].file).toBe("C:\\ssh.exe");
    expect(calls[0].args).toEqual([
      "-o", "NumberOfPasswordPrompts=1",
      "-o", "PreferredAuthentications=publickey,password",
      "-o", "KbdInteractiveAuthentication=no",
      "-o", "ConnectTimeout=15",
      "-o", "ServerAliveInterval=15",
      "-o", "ServerAliveCountMax=3",
      "-o", "StrictHostKeyChecking=accept-new",
      "-o", 'UserKnownHostsFile="C:/Users/A B/kh/known_hosts"',
      "-o", "PasswordAuthentication=no",
      "meuhost", "echo hi",
    ]);
  });

  it("turns password authentication off only when there is no password, for run and spawnTunnel", async () => {
    // Sem senha, o auxiliar sai com código 1 e o OpenSSH mandaria uma senha vazia: "Failed password" no sshd.
    const { exec, calls } = setup((c) => c.finish(0));
    await exec.run("h", "x", { password: null });
    exec.spawnTunnel("h", 5000, 7777, { password: null });
    await exec.run("h", "x", { password: "pw" });
    exec.spawnTunnel("h", 5000, 7777, { password: "pw" });
    const base = exec.baseArgs();
    const tunnelTail = ["-o", "ExitOnForwardFailure=yes", "-N", "-L", "127.0.0.1:5000:127.0.0.1:7777", "h"];
    expect(calls.map((c) => c.args)).toEqual([
      [...base, "-o", "PasswordAuthentication=no", "h", "x"],
      [...base, "-o", "PasswordAuthentication=no", ...tunnelTail],
      [...base, "h", "x"],
      [...base, ...tunnelTail],
    ]);
    expect(base.join(" ")).not.toContain("PasswordAuthentication");
  });

  it("refuses an invalid host in run and spawnTunnel without starting ssh", async () => {
    // O host vai ao ssh.exe como argumento: "-oProxyCommand=..." viraria uma opção.
    const { exec, calls } = setup((c) => c.finish(0));
    const invalid = ["", "-oProxyCommand=calc.exe", "-p", "a b", "h;rm", "h/x", "h\\x", "h\n", "hé", "h'x", "h*", "h$x"];
    const refusal = { kind: "other", message: "Nome de servidor inválido.", stderr: "" };
    for (const host of invalid) {
      const ran = await exec.run(host, "x", { password: "pw" }).catch((e: unknown) => e);
      expect(ran, JSON.stringify(host)).toBeInstanceOf(SshError);
      expect(ran, JSON.stringify(host)).toMatchObject(refusal);
      let thrown: unknown = null;
      try {
        exec.spawnTunnel(host, 5000, 7777, { password: null });
      } catch (e) {
        thrown = e;
      }
      expect(thrown, JSON.stringify(host)).toBeInstanceOf(SshError);
      expect(thrown, JSON.stringify(host)).toMatchObject(refusal);
    }
    expect(calls).toHaveLength(0);

    // Aliases do ~/.ssh/config, usuário@host, IPv4 e IPv6 continuam passando.
    for (const host of ["vps-API", "user@host.example-1", "10.0.0.1", "fe80::1%eth0", "[::1]", "a_b"]) {
      await exec.run(host, "x", { password: null });
      exec.spawnTunnel(host, 5000, 7777, { password: null });
      expect(calls.at(-2)!.args.slice(-2)).toEqual([host, "x"]);
      expect(calls.at(-1)!.args.at(-1)).toBe(host);
    }
    expect(calls).toHaveLength(12);
  });

  it("never enables keyboard-interactive (askpass safety precondition)", () => {
    // The askpass .cmd forwards the prompt text through cmd's %*, which is only safe
    // because server-controlled prompt text never reaches it. Keyboard-interactive
    // prompts are server-controlled, so they must stay disabled.
    const { exec } = setup();
    const args = exec.baseArgs();
    expect(args).toContain("KbdInteractiveAuthentication=no");
    expect(args).toContain("PreferredAuthentications=publickey,password");
    expect(args.join(" ")).not.toMatch(/keyboard-interactive|KbdInteractiveAuthentication=yes/i);
  });

  it("sets askpass env and the password only when given", async () => {
    const withPw = setup((c) => c.finish(0));
    await withPw.exec.run("h", "x", { password: "s3gredo" });
    const env = withPw.calls[0].options.env;
    expect(env.SSH_ASKPASS).toBe("C:\\ask\\askpass.cmd");
    expect(env.SSH_ASKPASS_REQUIRE).toBe("force");
    expect(env.DISPLAY).toBe("localhost:0");
    expect(env.ESCRITORIO_SSH_PW).toBe("s3gredo");
    expect(withPw.calls[0].args.join(" ")).not.toContain("s3gredo");

    process.env.ESCRITORIO_SSH_PW = "inherited";
    try {
      const noPw = setup((c) => c.finish(0));
      await noPw.exec.run("h", "x", { password: null });
      expect("ESCRITORIO_SSH_PW" in noPw.calls[0].options.env).toBe(false);
    } finally {
      delete process.env.ESCRITORIO_SSH_PW;
    }
  });

  it("gives every ssh process the askpass node through the environment", async () => {
    // O .cmd do auxiliar roda "%ESCRITORIO_ASKPASS_NODE%": pelo ambiente, um caminho com acento chega inteiro.
    const { exec, calls } = setup((c) => c.finish(0));
    await exec.run("h", "x", { password: null });
    await exec.run("h", "x", { password: "pw" });
    exec.spawnTunnel("h", 5000, 7777, { password: null });
    exec.spawnTunnel("h", 5000, 7777, { password: "pw" });
    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.options.env.ESCRITORIO_ASKPASS_NODE).toBe("C:\\Users\\Teste Claudião\\app\\electron.exe");
    }
  });

  it("pipes stdin to the process", async () => {
    const a = setup((c) => setImmediate(() => c.finish(0)));
    await a.exec.run("h", "cat", { password: null, stdin: "texto" });
    expect(a.children[0].stdinData).toBe("texto");

    const b = setup((c) => setImmediate(() => c.finish(0)));
    await b.exec.run("h", "cat", { password: null, stdin: Readable.from(["a", "b"]) });
    await new Promise((r) => setImmediate(r));
    expect(b.children[0].stdinData).toBe("ab");

    const c2 = setup((c) => setImmediate(() => c.finish(0)));
    await c2.exec.run("h", "cat", { password: null, stdin: Buffer.from("buf") });
    expect(c2.children[0].stdinData).toBe("buf");
  });

  it("times out, kills the process and throws SshError timeout", async () => {
    vi.useFakeTimers();
    const { exec, children } = setup();
    const p = exec.run("h", "sleep 9", { password: null, timeoutMs: 500 });
    const assertion = expect(p).rejects.toMatchObject({ kind: "timeout" });
    await vi.advanceTimersByTimeAsync(500);
    await assertion;
    expect(children[0].killed).toBe(true);
    await expect(p).rejects.toBeInstanceOf(SshError);
  });

  it("returns code, stdout and stderr from run", async () => {
    const { exec } = setup((c) => c.finish(3, "out", "err"));
    expect(await exec.run("h", "x", { password: null })).toEqual({ code: 3, stdout: "out", stderr: "err" });
  });

  it("runChecked classifies auth, host key and unreachable failures", async () => {
    const cases: [string, string][] = [
      ["Permission denied (publickey,password).", "auth_failed"],
      ["@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@", "host_key_changed"],
      ["Host key verification failed.", "host_key_changed"],
      ["ssh: Could not resolve hostname x", "unreachable"],
      ["Connection refused", "unreachable"],
      ["Connection timed out", "unreachable"],
      ["No route to host", "unreachable"],
      ["Network is unreachable", "unreachable"],
      ["Connection closed by 1.2.3.4 port 22", "unreachable"],
      ["algo estranho", "other"],
    ];
    for (const [err, kind] of cases) {
      expect(classifySshError(err)).toBe(kind);
      const { exec } = setup((c) => c.finish(255, "", err));
      await expect(exec.runChecked("h", "x", { password: "pw" })).rejects.toMatchObject({ kind, stderr: err });
    }
    const ok = setup((c) => c.finish(0, "fine", "w"));
    expect(await ok.exec.runChecked("h", "x", { password: null })).toEqual({ stdout: "fine", stderr: "w" });
  });

  it("classifies too many authentication failures as auth_exhausted, even next to Permission denied", async () => {
    // As chaves do ssh-agent esgotam o MaxAuthTries do servidor antes da senha: não é a senha que está errada.
    const cases = [
      "Received disconnect from 203.0.113.5 port 22:2: Too many authentication failures\r\nDisconnected from 203.0.113.5 port 22\r\n",
      "Received disconnect from 203.0.113.5: 2: Too many authentication failures for root\r\n",
      "Permission denied (publickey).\r\nReceived disconnect from 203.0.113.5 port 22:2: too many authentication failures\r\n",
    ];
    for (const err of cases) {
      expect(classifySshError(err)).toBe("auth_exhausted");
      const { exec } = setup((c) => c.finish(255, "", err));
      await expect(exec.runChecked("h", "x", { password: "pw" })).rejects.toMatchObject({ kind: "auth_exhausted", stderr: err });
    }
  });

  it("never puts the password in SshError messages", async () => {
    const { exec } = setup((c) => c.finish(255, "", "Permission denied (publickey,password)."));
    const e = await exec.runChecked("h", "x", { password: "hunter2" }).catch((x) => x);
    expect(String(e.message)).not.toContain("hunter2");
  });

  it("spawnTunnel binds both ends to 127.0.0.1 with ExitOnForwardFailure", () => {
    const { exec, calls } = setup();
    exec.spawnTunnel("meuhost", 5000, 7777, { password: "pw" });
    const args = calls[0].args;
    expect(args.slice(0, exec.baseArgs().length)).toEqual(exec.baseArgs());
    expect(args.slice(exec.baseArgs().length)).toEqual([
      "-o", "ExitOnForwardFailure=yes", "-N", "-L", "127.0.0.1:5000:127.0.0.1:7777", "meuhost",
    ]);
    expect(calls[0].options.env.ESCRITORIO_SSH_PW).toBe("pw");
  });
});
