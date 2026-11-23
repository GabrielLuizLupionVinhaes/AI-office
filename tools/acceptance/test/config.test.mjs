import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveAppPaths } from '../../../app/src/main/paths.ts';
import { prepareRun, removeTemp } from '../lib/app.mjs';
import { appEnv, CHROMIUM_ARGS, helperEnv, readConfig, REPO_ROOT, runPaths } from '../lib/config.mjs';
import { PLAN, planLines } from '../lib/plan.mjs';
import { hostMarkedNeedsPassword } from '../lib/steps.mjs';

const RUNNER = path.join(REPO_ROOT, 'tools', 'acceptance', 'run.mjs');
const dirs = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await removeTemp(dir);
});

/** O ambiente deste processo sem a senha (os testes nunca a definem nem a leem). */
function envWithoutPassword(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.ESCRITORIO_SSH_PW;
  return env;
}

describe('configuration', () => {
  it('reads the mode from the arguments and refuses unknown ones', () => {
    expect(readConfig({ TEMP: 'x' }, []).mode).toBe('run');
    expect(readConfig({}, ['--dry']).mode).toBe('dry');
    expect(readConfig({}, ['--attach-check']).mode).toBe('attach-check');
    expect(readConfig({}, ['--dry', '--attach-check']).errors).toHaveLength(1);
    expect(readConfig({}, ['--senha=x']).errors[0]).toMatch(/desconhecido/);
  });

  it('reads --only as an ordered list of steps and refuses invalid ones', () => {
    expect(readConfig({}, []).only).toBeNull();
    expect(readConfig({}, ['--only', '1,2,3,5,9']).only).toEqual([1, 2, 3, 5, 9]);
    expect(readConfig({}, ['--only=1,2']).only).toEqual([1, 2]);
    expect(readConfig({}, ['--dry', '--only', '1,9']).mode).toBe('dry');
    for (const bad of ['', '0,1', '10', '1,x', '2,1', '1,1', '3', '1,3', '1,2,5', '4', '1,2,4']) {
      const cfg = readConfig({}, ['--only', bad]);
      expect(cfg.errors.length, bad).toBeGreaterThan(0);
    }
    expect(readConfig({}, ['--only']).errors).toHaveLength(1);
  });

  it('has sane defaults and validates overrides', () => {
    const cfg = readConfig({ LOCALAPPDATA: 'C:\\L', ESCRITORIO_ACCEPT_TEMP: 'C:\\T' }, []);
    expect(cfg.errors).toEqual([]);
    expect(cfg.hostAlias).toBe('vps-API');
    expect(cfg.exe).toBe(path.join(REPO_ROOT, 'app', 'release', 'win-unpacked', 'Escritorio de IAs.exe'));
    expect(cfg.knownHostsSource).toBe(path.join('C:\\L', 'escritorio-ia', 'cli', 'known_hosts'));
    expect(cfg.awayWaitMs).toBe(90_000);
    expect(cfg.step7Gate).toBeNull();
    expect(readConfig({ ESCRITORIO_ACCEPT_TEMP: 'C:\\T', ESCRITORIO_ACCEPT_AWAY_WAIT_S: '120' }, []).awayWaitMs).toBe(120_000);
    expect(readConfig({ ESCRITORIO_ACCEPT_TEMP: 'C:\\T', ESCRITORIO_ACCEPT_AWAY_WAIT_S: '5' }, []).errors).toHaveLength(1);
    expect(readConfig({ ESCRITORIO_ACCEPT_TEMP: 'C:\\Teste Claudião' }, []).errors[0]).toMatch(/ASCII/);
    expect(readConfig({ ESCRITORIO_ACCEPT_TEMP: 'C:\\T', ESCRITORIO_ACCEPT_STEP7_GATE: 'go.txt' }, []).errors[0]).toMatch(/absoluto/);
    expect(readConfig({ ESCRITORIO_ACCEPT_TEMP: 'C:\\T', ESCRITORIO_ACCEPT_HOST: '-oProxyCommand=x' }, []).errors[0]).toMatch(/HOST/);
  });

  it("puts the app's data exactly where the app looks for it (temp APPDATA/LOCALAPPDATA)", () => {
    const p = runPaths('C:\\T\\escritorio-aceite-x');
    const app = resolveAppPaths({ APPDATA: p.appData, LOCALAPPDATA: p.localAppData }, 'C:\\Users\\User');
    expect(p.appDir).toBe(app.appData);
    expect(p.knownHosts).toBe(app.knownHostsFile);
    expect(p.hostsFile).toBe(app.hostsFile);
    expect(p.passwordsFile).toBe(app.passwordsFile);
    expect(app.askpassDir.startsWith(p.localAppData)).toBe(true);
  });

  it('never passes the password or ELECTRON_RUN_AS_NODE to the app or helpers', () => {
    const outer = {
      PATH: 'C:\\Windows', USERPROFILE: 'C:\\Users\\User', APPDATA: 'C:\\Users\\User\\AppData\\Roaming',
      ESCRITORIO_SSH_PW: 'nunca', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--inspect', ESCRITORIO_SMOKE: '1',
    };
    const p = runPaths('C:\\T\\escritorio-aceite-x');
    const env = appEnv(outer, p);
    expect(env).not.toHaveProperty('ESCRITORIO_SSH_PW');
    expect(env).not.toHaveProperty('ELECTRON_RUN_AS_NODE');
    expect(env).not.toHaveProperty('NODE_OPTIONS');
    expect(env).not.toHaveProperty('ESCRITORIO_SMOKE');
    expect(env).toMatchObject({
      PATH: 'C:\\Windows', USERPROFILE: 'C:\\Users\\User', APPDATA: p.appData, LOCALAPPDATA: p.localAppData,
      ESCRITORIO_HIDDEN_WINDOW: '1', ESCRITORIO_ACCEPTANCE_LOG: p.log,
    });
    const helper = helperEnv(outer);
    expect(helper).not.toHaveProperty('ESCRITORIO_SSH_PW');
    expect(helper).not.toHaveProperty('ELECTRON_RUN_AS_NODE');
    expect(helper.APPDATA).toBe(outer.APPDATA);
    expect(CHROMIUM_ARGS.every((a) => a.startsWith('--disable-'))).toBe(true);
  });

  it('prepares a temp folder with the trusted known_hosts and the server marked as needing a password', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'aceite-cfg-'));
    dirs.push(parent);
    const source = path.join(parent, 'known_hosts.src');
    fs.writeFileSync(source, 'vps ssh-ed25519 AAAA\n');
    const paths = prepareRun({ tempParent: parent, knownHostsSource: source, hostAlias: 'vps-API' });
    expect(path.basename(paths.root)).toMatch(/^escritorio-aceite-/);
    expect(fs.readFileSync(paths.knownHosts, 'utf-8')).toBe('vps ssh-ed25519 AAAA\n');
    // The same shape the app itself writes (HostManager): the chip asks for the password, no key-only login.
    expect(JSON.parse(fs.readFileSync(paths.hostsFile, 'utf-8'))).toEqual({ 'vps-API': { needsPassword: true } });
    expect(fs.existsSync(paths.passwordsFile)).toBe(false);
    expect(fs.statSync(paths.localAppData).isDirectory()).toBe(true);
    const ctx = { paths, cfg: { hostAlias: 'vps-API' } };
    expect(hostMarkedNeedsPassword(ctx)).toBe(true);
    fs.writeFileSync(paths.hostsFile, '{}');
    expect(hostMarkedNeedsPassword(ctx)).toBe(false);
    expect(await removeTemp(paths.root)).toBe(true);
  });
});

describe('runner entry point', () => {
  it('prints the 9-step plan in --dry without opening anything', () => {
    expect(PLAN.map((p) => p.step)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(planLines().filter((l) => l.startsWith('PASSO '))).toHaveLength(9);
    const r = spawnSync(process.execPath, [RUNNER, '--dry'], { env: envWithoutPassword(), encoding: 'utf-8', timeout: 30_000 });
    expect(r.stdout).toContain('--dry: nada é aberto');
    expect(r.stdout).toContain('PASSO 9 Limpeza');
    expect(r.stdout).toMatch(/DRY (OK|FALTANDO)/);
  });

  it('stops before launching anything when ESCRITORIO_SSH_PW is missing', () => {
    // An empty temp parent: if the runner went on, it would create a folder there.
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'aceite-nopw-'));
    dirs.push(parent);
    const r = spawnSync(process.execPath, [RUNNER], {
      env: envWithoutPassword({ ESCRITORIO_ACCEPT_TEMP: parent }), encoding: 'utf-8', timeout: 30_000,
    });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('ESCRITORIO_SSH_PW ausente: nada foi aberto.');
    expect(fs.readdirSync(parent)).toEqual([]);
  });

  it('refuses unknown arguments', () => {
    const r = spawnSync(process.execPath, [RUNNER, '--whatever'], { env: envWithoutPassword(), encoding: 'utf-8', timeout: 30_000 });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('CONFIGURAÇÃO argumento desconhecido: --whatever');
  });
});
