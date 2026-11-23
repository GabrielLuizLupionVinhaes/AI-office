import { describe, expect, it } from 'vitest';

import { createSshExec } from '../../../packages/connection/src/sshExec.ts';
import { chooseTunnel, containsPath, isAppTunnel, parseProcessList } from '../lib/tunnel.mjs';

const SSH = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe';
const TEMP_KNOWN_HOSTS = 'C:\\Users\\User\\AppData\\Local\\Temp\\escritorio-aceite-Ab12Cd\\AppData\\Roaming\\escritorio-ia\\known_hosts';
const REAL_APP_KNOWN_HOSTS = 'C:\\Users\\User\\AppData\\Roaming\\escritorio-ia\\known_hosts';
const CLI_KNOWN_HOSTS = 'C:\\Users\\User\\AppData\\Local\\escritorio-ia\\cli\\known_hosts';

/** O que o libuv faz com cada argumento ao montar a linha de comando do Windows (quote_cmd_arg). */
function quoteArg(arg) {
  if (arg === '') return '""';
  if (!/[ \t"]/.test(arg)) return arg;
  if (!/["\\]/.test(arg)) return `"${arg}"`;
  let out = '"';
  let slashes = 0;
  for (const ch of arg) {
    if (ch === '\\') {
      slashes++;
      continue;
    }
    if (ch === '"') out += '\\'.repeat(slashes * 2 + 1) + '"';
    else out += '\\'.repeat(slashes) + ch;
    slashes = 0;
  }
  return `${out}${'\\'.repeat(slashes * 2)}"`;
}

/** A linha de comando que o app gera de verdade (createSshExec, com um spawn que só anota). */
function appCommandLines(knownHostsFile) {
  const calls = [];
  const spawn = (cmd, args) => {
    calls.push([cmd, ...args].map(quoteArg).join(' '));
    // O bastante para o run() não quebrar: nenhum evento chega.
    return { stdout: { on() {} }, stderr: { on() {} }, stdin: { on() {}, end() {} }, on() {}, kill() {} };
  };
  const exec = createSshExec({
    sshExe: SSH, knownHostsFile, askpassCmd: 'C:\\x\\askpass.cmd', askpassNodeExe: 'C:\\x\\node.exe', spawn,
  });
  exec.spawnTunnel('vps-API', 52011, 43123, { password: 'segredo' });
  void exec.run('vps-API', 'echo ok', { password: 'segredo', timeoutMs: 1 }).catch(() => {});
  return { tunnel: calls[0], run: calls[1] };
}

const proc = (commandLine, name = 'ssh.exe') => ({ pid: 4242, name, commandLine });

describe('the tunnel filter (step 8)', () => {
  it('matches the tunnel the app opens with the temp known_hosts', () => {
    const { tunnel } = appCommandLines(TEMP_KNOWN_HOSTS);
    expect(tunnel).toContain(' -N ');
    expect(tunnel).toContain(' -L 127.0.0.1:52011:127.0.0.1:43123 ');
    expect(isAppTunnel(proc(tunnel), TEMP_KNOWN_HOSTS)).toBe(true);
    // The path may be given with either slash, in any case.
    expect(isAppTunnel(proc(tunnel), TEMP_KNOWN_HOSTS.replaceAll('\\', '/').toUpperCase())).toBe(true);
    expect(isAppTunnel(proc(tunnel, 'SSH.EXE'), TEMP_KNOWN_HOSTS)).toBe(true);
  });

  it("never matches the user's VS Code sessions", () => {
    const vscode = [
      `${SSH} -T -D 53412 vps-API sh`,
      `"${SSH}" -T -D 61000 -o ConnectTimeout=15 vps-API sh`,
      `C:\\WINDOWS\\System32\\OpenSSH\\ssh.exe -T -D 50123 -o ConnectTimeout=15 -o "UserKnownHostsFile=C:/Users/User/.ssh/known_hosts" vps-API sh`,
      `${SSH} -T -D 50124 -L 127.0.0.1:3000:127.0.0.1:3000 vps-API sh`,
      `${SSH} -v -T -D 52000 vps-API bash`,
    ];
    for (const commandLine of vscode) {
      expect(isAppTunnel(proc(commandLine), TEMP_KNOWN_HOSTS)).toBe(false);
      // Not even against the real app's own known_hosts.
      expect(isAppTunnel(proc(commandLine), REAL_APP_KNOWN_HOSTS)).toBe(false);
    }
  });

  it("never matches other ssh.exe: the app's commands, another app instance, the CLI tool", () => {
    const { run } = appCommandLines(TEMP_KNOWN_HOSTS);
    // Same known_hosts, but a command (not a tunnel): no -N / -L.
    expect(isAppTunnel(proc(run), TEMP_KNOWN_HOSTS)).toBe(false);
    // The user's real app (or the CLI tool) opens the same kind of tunnel with another known_hosts.
    expect(isAppTunnel(proc(appCommandLines(REAL_APP_KNOWN_HOSTS).tunnel), TEMP_KNOWN_HOSTS)).toBe(false);
    expect(isAppTunnel(proc(appCommandLines(CLI_KNOWN_HOSTS).tunnel), TEMP_KNOWN_HOSTS)).toBe(false);
    // A longer file name that starts with ours.
    expect(isAppTunnel(proc(appCommandLines(`${TEMP_KNOWN_HOSTS}2`).tunnel), TEMP_KNOWN_HOSTS)).toBe(false);
  });

  it('needs every part: ssh.exe, -N exactly, -L on 127.0.0.1 and the path', () => {
    const { tunnel } = appCommandLines(TEMP_KNOWN_HOSTS);
    expect(isAppTunnel(proc(tunnel, 'node.exe'), TEMP_KNOWN_HOSTS)).toBe(false);
    expect(isAppTunnel(proc(tunnel.replace(' -N ', ' -n ')), TEMP_KNOWN_HOSTS)).toBe(false);
    expect(isAppTunnel(proc(tunnel.replace(' -N ', ' ')), TEMP_KNOWN_HOSTS)).toBe(false);
    expect(isAppTunnel(proc(tunnel.replace('-L 127.0.0.1:', '-L 0.0.0.0:')), TEMP_KNOWN_HOSTS)).toBe(false);
    expect(isAppTunnel(proc(tunnel.replace('-L 127.0.0.1:', '-D 127.0.0.1:')), TEMP_KNOWN_HOSTS)).toBe(false);
    // Without access to the command line (another user's process) nothing matches.
    expect(isAppTunnel(proc(null), TEMP_KNOWN_HOSTS)).toBe(false);
    expect(isAppTunnel(proc(tunnel), '')).toBe(false);
    expect(isAppTunnel(null, TEMP_KNOWN_HOSTS)).toBe(false);
    expect(containsPath(null, TEMP_KNOWN_HOSTS)).toBe(false);
  });

  it('kills only when exactly one tunnel of the app exists', () => {
    const { tunnel } = appCommandLines(TEMP_KNOWN_HOSTS);
    const vscode = { pid: 10, name: 'ssh.exe', commandLine: `${SSH} -T -D 53412 vps-API sh` };
    const other = { pid: 11, name: 'ssh.exe', commandLine: appCommandLines(REAL_APP_KNOWN_HOSTS).tunnel };
    const ours = { pid: 12, name: 'ssh.exe', commandLine: tunnel };
    expect(chooseTunnel([vscode, other, ours], TEMP_KNOWN_HOSTS)).toEqual({ ok: true, pid: 12, total: 3 });
    expect(chooseTunnel([vscode, other], TEMP_KNOWN_HOSTS)).toMatchObject({ ok: false, matches: 0, total: 2 });
    const twice = chooseTunnel([ours, { ...ours, pid: 13 }, vscode], TEMP_KNOWN_HOSTS);
    expect(twice).toMatchObject({ ok: false, matches: 2 });
    expect(twice).not.toHaveProperty('pid');
  });

  it("reads PowerShell's ConvertTo-Json output (nothing, one object or a list)", () => {
    expect(parseProcessList('')).toEqual([]);
    expect(parseProcessList('  \r\n')).toEqual([]);
    expect(parseProcessList('{"ProcessId":7,"Name":"ssh.exe","CommandLine":"ssh -T"}')).toEqual([
      { pid: 7, name: 'ssh.exe', commandLine: 'ssh -T' },
    ]);
    expect(parseProcessList('[{"ProcessId":7,"Name":"ssh.exe","CommandLine":null},{"ProcessId":"x"}]')).toEqual([
      { pid: 7, name: 'ssh.exe', commandLine: null },
    ]);
  });
});
