import { EventEmitter } from "node:events";
import net from "node:net";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { SshError, type SshExec } from "../src/sshExec.js";
import { findFreePort, openTunnel, waitForPort } from "../src/tunnel.js";

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: string | null = null;
  killCalls = 0;
  kill(): boolean {
    this.killCalls++;
    if (this.exitCode === null && this.signalCode === null) {
      this.signalCode = "SIGTERM";
      this.emit("exit", null, "SIGTERM");
      this.emit("close", null, "SIGTERM");
    }
    return true;
  }
}

const servers: net.Server[] = [];
const children: FakeChild[] = [];
afterEach(async () => {
  for (const c of children.splice(0)) c.kill();
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
});

function fakeExec(onSpawn: (child: FakeChild, localPort: number) => void): SshExec {
  return {
    spawnTunnel(_host: string, localPort: number) {
      const child = new FakeChild();
      children.push(child);
      onSpawn(child, localPort);
      return child as unknown as ChildProcess;
    },
  } as unknown as SshExec;
}

const base = { host: "h", remotePort: 7777, password: null as string | null };

describe("tunnel", () => {
  it("resolves when the forwarded port accepts connections", async () => {
    const exec = fakeExec((_c, port) => {
      const s = net.createServer((sock) => sock.destroy());
      servers.push(s);
      setTimeout(() => s.listen(port, "127.0.0.1"), 50);
    });
    const t = await openTunnel({ exec, ...base, readyTimeoutMs: 3000 });
    expect(t.localPort).toBeGreaterThan(0);
    expect(children[0].killCalls).toBe(0);
    t.close();
    await t.exited;
  });

  it("kills the tunnel process when the port never opens", async () => {
    const exec = fakeExec(() => {});
    const err = await openTunnel({ exec, ...base, readyTimeoutMs: 300 }).catch((e) => e);
    expect(err).toBeInstanceOf(SshError);
    expect(err.kind).toBe("timeout");
    expect(children[0].killCalls).toBeGreaterThan(0);
  });

  it("rejects with auth_failed when ssh exits with Permission denied", async () => {
    const exec = fakeExec((c) => {
      setTimeout(() => {
        c.stderr.write("Permission denied (publickey,password).\n");
        c.exitCode = 255;
        c.emit("exit", 255, null);
        c.emit("close", 255, null);
      }, 20);
    });
    const err = await openTunnel({ exec, ...base, readyTimeoutMs: 3000, password: "segredo" }).catch((e) => e);
    expect(err).toBeInstanceOf(SshError);
    expect(err.kind).toBe("auth_failed");
    expect(err.message).not.toContain("segredo");
  });

  it("close kills the process", async () => {
    const exec = fakeExec((_c, port) => {
      const s = net.createServer((sock) => sock.destroy());
      servers.push(s);
      s.listen(port, "127.0.0.1");
    });
    const t = await openTunnel({ exec, ...base, readyTimeoutMs: 3000 });
    t.close();
    t.close();
    expect(children[0].killCalls).toBe(1);
    await expect(t.exited).resolves.toMatchObject({ code: null });
  });

  it("rejects when ssh.exe cannot be started", async () => {
    const exec = fakeExec((c) => {
      setTimeout(() => c.emit("error", Object.assign(new Error("spawn ssh.exe ENOENT"), { code: "ENOENT" })), 10);
    });
    const err = await openTunnel({ exec, ...base, readyTimeoutMs: 3000 }).catch((e) => e);
    expect(err).toBeInstanceOf(SshError);
    expect(err.kind).toBe("other");
    expect(err.message).toBe("Não foi possível iniciar o ssh.exe.");
  });

  it("exited resolves once with the code and stderr", async () => {
    const exec = fakeExec((_c, port) => {
      const s = net.createServer((sock) => sock.destroy());
      servers.push(s);
      s.listen(port, "127.0.0.1");
    });
    const t = await openTunnel({ exec, ...base, readyTimeoutMs: 3000 });
    const c = children[0];
    c.stderr.write("boom");
    await new Promise((r) => setImmediate(r));
    c.exitCode = 3;
    c.emit("close", 3, null);
    c.emit("close", 9, null);
    await expect(t.exited).resolves.toEqual({ code: 3, stderr: "boom" });
  });

  it("stops waiting as soon as the process exits", async () => {
    const exec = fakeExec((c) => {
      setTimeout(() => {
        c.stderr.write("Permission denied (publickey,password).");
        c.exitCode = 255;
        c.emit("close", 255, null);
      }, 50);
    });
    const start = Date.now();
    const err = await openTunnel({ exec, ...base, readyTimeoutMs: 5000 }).catch((e) => e);
    expect(Date.now() - start).toBeLessThan(2000);
    expect(err.kind).toBe("auth_failed");
  });

  it("findFreePort returns a bindable port and waitForPort aborts cleanly", async () => {
    const port = await findFreePort();
    expect(port).toBeGreaterThan(0);
    const ac = new AbortController();
    const p = waitForPort(port, 5000, ac.signal).catch((e) => e);
    setTimeout(() => ac.abort(), 30);
    expect((await p) instanceof Error).toBe(true);
  });
});
