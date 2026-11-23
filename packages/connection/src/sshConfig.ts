import { existsSync, readFileSync } from "node:fs";

export interface SshHostEntry {
  alias: string;
  hostName: string | null;
  user: string | null;
  port: number | null;
}

const LINE = /^([^\s=]+)(?:\s*=\s*|\s+)(.*)$/;

export function parseSshConfig(text: string): SshHostEntry[] {
  const entries: SshHostEntry[] = [];
  const seen = new Set<string>();
  let current: SshHostEntry[] = [];

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const m = LINE.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();

    if (key === "host") {
      current = [];
      for (const name of value.split(/\s+/)) {
        if (name === "" || /[*?!]/.test(name) || seen.has(name)) continue;
        seen.add(name);
        const entry: SshHostEntry = { alias: name, hostName: null, user: null, port: null };
        entries.push(entry);
        current.push(entry);
      }
    } else if (key === "match") {
      current = [];
    } else if (key === "hostname") {
      for (const e of current) e.hostName ??= value;
    } else if (key === "user") {
      for (const e of current) e.user ??= value;
    } else if (key === "port") {
      const port = Number(value);
      if (Number.isInteger(port) && port > 0 && port <= 65535) {
        for (const e of current) e.port ??= port;
      }
    }
  }
  return entries;
}

export function listSshHosts(configPath: string): SshHostEntry[] {
  if (!existsSync(configPath)) return [];
  return parseSshConfig(readFileSync(configPath, "utf8"));
}
