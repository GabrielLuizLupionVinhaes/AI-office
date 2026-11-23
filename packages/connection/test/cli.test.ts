import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { assertAsciiPath, defaultAskpassDir } from '../src/askpass.js';
import { cliAskpassDir, contiguity, createReconnectCounter, parseArgs, STOP_SCRIPT } from '../src/cli.js';

const hasBash = spawnSync('bash', ['-c', 'exit 0'], { timeout: 30_000 }).status === 0;

describe('cli', () => {
  it('parses the commands and rejects bad usage', () => {
    expect(parseArgs(['vps', 'status'])).toEqual({ ok: true, host: 'vps', command: 'status' });
    expect(parseArgs(['vps', 'stop-service'])).toEqual({ ok: true, host: 'vps', command: 'stop-service' });
    expect(parseArgs(['vps', 'smoke', '/root/x'])).toEqual({ ok: true, host: 'vps', command: 'smoke', cwd: '/root/x' });
    expect(parseArgs(['vps', 'drop-test', '/root/x'])).toEqual({ ok: true, host: 'vps', command: 'drop-test', cwd: '/root/x' });
    expect(parseArgs([]).ok).toBe(false);
    expect(parseArgs(['vps']).ok).toBe(false);
    expect(parseArgs(['vps', 'bogus']).ok).toBe(false);
    expect(parseArgs(['vps', 'smoke']).ok).toBe(false);
    expect(parseArgs(['vps', 'drop-test']).ok).toBe(false);
    expect(parseArgs(['vps', 'status', 'extra']).ok).toBe(false);
    expect(parseArgs(['vps', 'smoke', '/a', 'extra']).ok).toBe(false);
    expect(parseArgs(['', 'status']).ok).toBe(false);
    expect(parseArgs(['user@host.example-1', 'status']).ok).toBe(true);
    for (const host of ['-oHostName=x', 'a b', 'h;rm', 'h/x']) expect(parseArgs([host, 'status']).ok).toBe(false);
    for (const cwd of ['C:/Program Files/Git/root/x', 'c:\\x', '~/x', 'rel/x', '/root\\x']) {
      const r = parseArgs(['vps', 'smoke', cwd]);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain('MSYS_NO_PATHCONV=1');
    }
  });

  it('counts reconnections only after the deliberate drop', () => {
    const feed = (c: ReturnType<typeof createReconnectCounter>, states: string[]) => states.forEach((s) => c.onState(s as never));
    const c = createReconnectCounter();
    feed(c, ['connecting', 'tunneling', 'connected']);
    c.arm();
    feed(c, ['reconnecting', 'connecting', 'tunneling', 'connected']);
    expect(c.count).toBe(1);
    feed(c, ['connected']);
    expect(c.count).toBe(1);
    const early = createReconnectCounter();
    feed(early, ['connecting', 'reconnecting', 'connecting', 'connected']);
    expect(early.count).toBe(0);
  });

  it('installs its askpass in its own folder, never in the app one', () => {
    // O app grava em <local>\escritorio-ia\askpass um .cmd com ELECTRON_RUN_AS_NODE=1; a CLI, um sem. Na mesma
    // pasta, a CLI rodando com o app aberto faria o próximo login com senha do app abrir o Electron como app.
    const local = 'C:\\Users\\User\\AppData\\Local';
    expect(cliAskpassDir(local)).toBe('C:\\Users\\User\\AppData\\Local\\escritorio-ia\\cli\\askpass');
    expect(cliAskpassDir(`${local}\\`)).toBe(cliAskpassDir(local));
    expect(cliAskpassDir(local)).not.toBe(defaultAskpassDir(local));
    expect(() => assertAsciiPath(cliAskpassDir(local))).not.toThrow();
  });

  it('counts gaps and duplicates in a seq list', () => {
    expect(contiguity([])).toEqual({ gaps: 0, duplicates: 0 });
    expect(contiguity([1, 2, 3, 4])).toEqual({ gaps: 0, duplicates: 0 });
    expect(contiguity([1, 2, 4, 5])).toEqual({ gaps: 1, duplicates: 0 });
    expect(contiguity([1, 5])).toEqual({ gaps: 3, duplicates: 0 });
    expect(contiguity([1, 2, 3, 2, 3, 4])).toEqual({ gaps: 0, duplicates: 2 });
    expect(contiguity([7, 8, 8, 10])).toEqual({ gaps: 1, duplicates: 1 });
  });

  it.skipIf(!hasBash)('stop script passes bash -n and only signals with TERM after the identity check', () => {
    const syntax = spawnSync('bash', ['-n'], { input: STOP_SCRIPT, encoding: 'utf8', timeout: 30_000 });
    expect(syntax.stderr).toBe('');
    expect(syntax.status).toBe(0);
    expect(STOP_SCRIPT).toContain('set -euo pipefail');
    expect(STOP_SCRIPT.trimEnd().split('\n').at(-1)).toBe('main');
    const kills = STOP_SCRIPT.split('\n').filter((l) => /\bkill\b/.test(l) && !/^\s*#/.test(l));
    const signals = kills.filter((l) => !/kill -0\b/.test(l));
    expect(signals.length).toBeGreaterThan(0);
    for (const l of signals) expect(l).toMatch(/kill -TERM\b/);
    expect(STOP_SCRIPT).not.toMatch(/kill\s+-(9|KILL|SIGKILL|s\s*KILL)/i);
    // todo kill -TERM vem logo depois de is_our_service na mesma linha ou na anterior
    const lines = STOP_SCRIPT.split('\n');
    lines.forEach((l, i) => {
      if (/kill -TERM/.test(l)) expect(/is_our_service/.test(l) || /is_our_service/.test(lines[i - 1] ?? '')).toBe(true);
    });
    for (const needle of ['/proc/$pid/cwd', '/proc/$pid/cmdline', 'pwd -P', 'service.mjs']) {
      expect(STOP_SCRIPT).toContain(needle);
    }
    // Candidatos pelo executável, um binário de "$BASE/runtime" (readlink do link mágico): o comm não identifica
    // o serviço (no Node 24 ele é "MainThread"), e nem comm nem stat são lidos.
    expect(STOP_SCRIPT).toContain('runtime_dir="$(cd "$BASE/runtime" 2>/dev/null && pwd -P)" || return 0');
    expect(STOP_SCRIPT).toContain('exe="$(readlink "$entry/exe" 2>/dev/null)" || continue');
    expect(STOP_SCRIPT).toContain('case "$exe" in "$runtime_dir"/*) ;; *) continue ;; esac');
    expect(STOP_SCRIPT).not.toMatch(/\/comm\b|\/stat\b|\s-ef\s/);
    // A mesma checagem de identidade do bloco comum: argv exato `node service.mjs`.
    expect(STOP_SCRIPT).toContain('[ "$count" -eq 2 ] || return 1');
    expect(STOP_SCRIPT).toContain('case "$first" in node | */node) ;; *) return 1 ;; esac');
    expect(STOP_SCRIPT).toContain('case "$second" in service.mjs | */service.mjs) ;; *) return 1 ;; esac');
  });
});
