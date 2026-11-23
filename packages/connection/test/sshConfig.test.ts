import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSshConfig, listSshHosts } from "../src/sshConfig.js";

const VPS = `Host vps-API
    HostName 10.0.0.1
    User root
    Port 22
    PubkeyAuthentication no
    PasswordAuthentication yes
    StrictHostKeyChecking no
    UserKnownHostsFile=/dev/null
    LogLevel ERROR
    ServerAliveInterval 60
    ServerAliveCountMax 3
`;

describe("parseSshConfig", () => {
  it("parses host blocks with HostName, User and Port", () => {
    expect(parseSshConfig(VPS)).toEqual([
      { alias: "vps-API", hostName: "10.0.0.1", user: "root", port: 22 },
    ]);
  });

  it("accepts key=value and mixed case", () => {
    const text = "HOST a\n  hostname=h.example\n  USER = bob\n  pORt=2222\nHost b\n";
    expect(parseSshConfig(text)).toEqual([
      { alias: "a", hostName: "h.example", user: "bob", port: 2222 },
      { alias: "b", hostName: null, user: null, port: null },
    ]);
  });

  it("skips wildcard and negated hosts", () => {
    const text = "Host *\n  User x\nHost web-?\nHost !bad\nHost ok\n  User u\n";
    expect(parseSshConfig(text)).toEqual([
      { alias: "ok", hostName: null, user: "u", port: null },
    ]);
  });

  it("splits multiple aliases on one Host line", () => {
    const text = "Host one two *.x\n  HostName h\n  Port 2200\n";
    expect(parseSshConfig(text)).toEqual([
      { alias: "one", hostName: "h", user: null, port: 2200 },
      { alias: "two", hostName: "h", user: null, port: 2200 },
    ]);
  });

  it("ignores comments, Match and Include", () => {
    const text = [
      "# comment",
      "Include other.conf",
      "",
      "Host a",
      "  # inner",
      "  HostName h1",
      "Match host b",
      "  User ignored",
      "Host a",
      "  HostName h2",
    ].join("\n");
    expect(parseSshConfig(text)).toEqual([
      { alias: "a", hostName: "h1", user: null, port: null },
    ]);
  });
});

describe("listSshHosts", () => {
  it("returns an empty list for a missing file", () => {
    expect(listSshHosts(join(tmpdir(), "nao-existe-ssh-config-xyz"))).toEqual([]);
  });

  it("reads a file from disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "sshcfg-"));
    try {
      const p = join(dir, "config");
      writeFileSync(p, VPS);
      expect(listSshHosts(p)[0]?.alias).toBe("vps-API");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
