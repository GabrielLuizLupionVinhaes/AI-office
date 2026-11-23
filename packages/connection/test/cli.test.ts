import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { contiguity, parseArgs, STOP_SCRIPT } from '../src/cli.js';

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
    for (const needle of ['/proc/$pid/comm', '/proc/$pid/cwd', '/proc/$pid/cmdline', 'pwd -P', 'service.mjs']) {
      expect(STOP_SCRIPT).toContain(needle);
    }
  });
});
