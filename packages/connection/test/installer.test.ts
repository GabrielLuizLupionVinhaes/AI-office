import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NODE_VERSION, readRemoteScript, type RemoteStatus } from '../src/bundle.js';
import { ensureService, InstallError, type InstallStep } from '../src/installer.js';
import { SshError, type SshExec, type SshRunOpts } from '../src/sshExec.js';

type RunResult = { code: number; stdout: string; stderr: string };
interface Call { host: string; command: string; opts: SshRunOpts }
type Step = RunResult | Error;

/** SshExec falso: responde às chamadas de `run` em ordem; chamada a mais falha o teste. */
function scripted(steps: Step[]): { exec: SshExec; calls: Call[] } {
  const calls: Call[] = [];
  const exec: SshExec = {
    baseArgs: () => [],
    run: async (host, command, opts) => {
      calls.push({ host, command, opts });
      const step = steps[calls.length - 1];
      if (step === undefined) throw new Error(`chamada inesperada: ${command.slice(0, 60)}`);
      if (step instanceof Error) throw step;
      return step;
    },
    runChecked: async () => {
      throw new Error('runChecked não deve ser usado');
    },
    spawnTunnel: () => {
      throw new Error('spawnTunnel não deve ser usado');
    },
  };
  return { exec, calls };
}

const SERVER = { port: 41000, token: 'abcdef0123', serviceVersion: '1.0.0' };

function status(over: Partial<RemoteStatus> = {}): RemoteStatus {
  return {
    os: 'Linux', arch: 'x86_64', glibc: '2.31', runtimeVersion: NODE_VERSION, installedVersion: '1.0.0',
    running: true, server: SERVER, activeTurns: 0, ...over,
  };
}

const statusOut = (s: RemoteStatus): RunResult => ({ code: 0, stdout: `ESCRITORIO_STATUS ${JSON.stringify(s)}\n`, stderr: '' });
const missing = () => statusOut(status({ runtimeVersion: null, installedVersion: null, running: false, server: null, activeTurns: null }));

describe('ensureService', () => {
  let dir: string;
  let tarPath: string;
  const tarBytes = Buffer.from([0x1f, 0x8b, 8, 0, 1, 2, 3, 250, 251, 252]);
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'installer-'));
    tarPath = join(dir, 'service.tar.gz');
    writeFileSync(tarPath, tarBytes);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const bundle = (version = '2.0.0') => ({ tarGzPath: tarPath, version });
  const base = { host: 'srv', password: 'segredo' };
  const v2 = (): RunResult => statusOut(status({ installedVersion: '2.0.0', server: { ...SERVER, serviceVersion: '2.0.0' } }));

  it('returns the running server without installing when versions match', async () => {
    const { exec, calls } = scripted([v2()]);
    const steps: InstallStep[] = [];
    const r = await ensureService({ ...base, exec, bundle: bundle(), onStep: (s) => steps.push(s) });
    expect(r).toEqual({ port: 41000, token: 'abcdef0123', serviceVersion: '2.0.0', deferredUpdate: false });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command).toBe('bash -s');
    expect(calls[0]!.opts).toMatchObject({ password: 'segredo', stdin: readRemoteScript('status.sh'), timeoutMs: 60_000 });
    expect(steps).toEqual(['checking']);
  });

  it('defers the update while turns are active', async () => {
    const { exec, calls } = scripted([statusOut(status({ activeTurns: 2 }))]);
    const r = await ensureService({ ...base, exec, bundle: bundle() });
    expect(r).toEqual({ port: 41000, token: 'abcdef0123', serviceVersion: '1.0.0', deferredUpdate: true });
    expect(calls).toHaveLength(1);
  });

  it('defers the update when activeTurns is unknown', async () => {
    const { exec } = scripted([statusOut(status({ activeTurns: null }))]);
    const r = await ensureService({ ...base, exec, bundle: bundle() });
    expect(r.deferredUpdate).toBe(true);
    expect(r.serviceVersion).toBe('1.0.0');
  });

  it('updates now when the version differs and no turn is active', async () => {
    const { exec, calls } = scripted([statusOut(status({ activeTurns: 0 })), v2()]);
    const r = await ensureService({ ...base, exec, bundle: bundle() });
    expect(r).toEqual({ ...SERVER, serviceVersion: '2.0.0', deferredUpdate: false });
    expect(calls[1]!.command.endsWith(' install 2.0.0')).toBe(true);
  });

  it('uploads and installs when the service is missing', async () => {
    const { exec, calls } = scripted([missing(), v2()]);
    const steps: InstallStep[] = [];
    const r = await ensureService({ ...base, exec, bundle: bundle(), onStep: (s) => steps.push(s) });
    expect(r).toEqual({ ...SERVER, serviceVersion: '2.0.0', deferredUpdate: false });
    expect(steps).toEqual(['checking', 'installing']);
    expect(calls[1]!.opts.timeoutMs).toBe(900_000);
    expect(calls[1]!.opts.password).toBe('segredo');
  });

  it('uses --start-only when installed but stopped', async () => {
    const stopped = statusOut(status({ installedVersion: '2.0.0', running: false, server: null, activeTurns: null }));
    const { exec, calls } = scripted([stopped, v2()]);
    const steps: InstallStep[] = [];
    const r = await ensureService({ ...base, exec, bundle: bundle(), onStep: (s) => steps.push(s) });
    expect(r.deferredUpdate).toBe(false);
    expect(steps).toEqual(['checking', 'starting']);
    expect(calls[1]!.command.endsWith(' install --start-only')).toBe(true);
    expect(calls[1]!.opts.stdin).toBeUndefined();
    expect(calls[1]!.opts.timeoutMs).toBe(120_000);
  });

  it('does a full install when the runtime is not v24.22.3', async () => {
    const stopped = statusOut(status({ installedVersion: '2.0.0', runtimeVersion: null, running: false, server: null, activeTurns: null }));
    const { exec, calls } = scripted([stopped, v2()]);
    await ensureService({ ...base, exec, bundle: bundle() });
    expect(calls[1]!.command.endsWith(' install 2.0.0')).toBe(true);
    expect(calls[1]!.opts.stdin).toEqual(tarBytes);
  });

  it('repairs with a full install when running without a readable server', async () => {
    const { exec, calls } = scripted([statusOut(status({ server: null })), v2()]);
    await ensureService({ ...base, exec, bundle: bundle() });
    expect(calls[1]!.command.endsWith(' install 2.0.0')).toBe(true);
  });

  it('sends the gzip+base64 install script, the version as $1 and the bundle on stdin', async () => {
    const { exec, calls } = scripted([missing(), v2()]);
    await ensureService({ ...base, exec, bundle: bundle() });
    const cmd = calls[1]!.command;
    const m = /^bash -c "\$\(printf %s '([A-Za-z0-9+/=]+)' \| base64 -d \| gzip -dc\)" install 2\.0\.0$/.exec(cmd);
    expect(m).not.toBeNull();
    expect(gunzipSync(Buffer.from(m![1]!, 'base64')).toString('utf8')).toBe(readRemoteScript('install.sh'));
    expect(calls[1]!.opts.stdin).toEqual(readFileSync(tarPath));
  });

  it('keeps the install command under 30 000 characters', async () => {
    const { exec, calls } = scripted([missing(), v2()]);
    await ensureService({ ...base, exec, bundle: bundle() });
    expect(calls[1]!.command.length).toBeLessThan(30_000);
  });

  it('rejects an invalid bundle version before running anything', async () => {
    const { exec, calls } = scripted([]);
    await expect(ensureService({ ...base, exec, bundle: bundle("1.0'; rm -rf ~") })).rejects.toMatchObject({
      name: 'InstallError', kind: 'install_failed', message: 'Versão do pacote inválida.', logTail: '',
    });
    expect(calls).toHaveLength(0);
  });

  it('maps unsupported and failed installs to InstallError', async () => {
    const stderr = Array.from({ length: 60 }, (_, i) => `linha ${i + 1}`).join('\n');
    const unsupported = scripted([missing(), { code: 3, stdout: 'ESCRITORIO_ERROR unsupported glibc 2.17 é antiga\n', stderr }]);
    const err1 = await ensureService({ ...base, exec: unsupported.exec, bundle: bundle() }).catch((e: unknown) => e);
    expect(err1).toBeInstanceOf(InstallError);
    expect(err1).toMatchObject({ kind: 'unsupported', message: 'Este servidor não é compatível: glibc 2.17 é antiga' });
    const tail = (err1 as InstallError).logTail.split('\n');
    expect(tail).toHaveLength(40);
    expect(tail[0]).toBe('linha 21');
    expect(tail.at(-1)).toBe('linha 60');

    const noReason = scripted([missing(), { code: 3, stdout: '', stderr: '' }]);
    await expect(ensureService({ ...base, exec: noReason.exec, bundle: bundle() })).rejects.toMatchObject({
      kind: 'unsupported', message: 'Este servidor não é compatível: motivo desconhecido',
    });

    const failed = scripted([missing(), { code: 4, stdout: 'ESCRITORIO_ERROR install_failed npm ci falhou\n', stderr: 'boom' }]);
    await expect(ensureService({ ...base, exec: failed.exec, bundle: bundle() })).rejects.toMatchObject({
      kind: 'install_failed', message: 'A instalação do serviço falhou: npm ci falhou', logTail: 'boom',
    });

    const bare = scripted([missing(), { code: 1, stdout: '', stderr: 'x' }]);
    await expect(ensureService({ ...base, exec: bare.exec, bundle: bundle() })).rejects.toMatchObject({
      kind: 'install_failed', message: 'A instalação do serviço falhou.',
    });

    const garbage = scripted([missing(), { code: 0, stdout: 'nada\n', stderr: 'e' }]);
    await expect(ensureService({ ...base, exec: garbage.exec, bundle: bundle() })).rejects.toMatchObject({
      kind: 'install_failed', message: 'Resposta inválida do instalador.', logTail: 'e',
    });

    const badStatus = scripted([{ code: 1, stdout: '', stderr: 'oops' }]);
    await expect(ensureService({ ...base, exec: badStatus.exec, bundle: bundle() })).rejects.toMatchObject({
      kind: 'install_failed', message: 'Não foi possível ler o estado do servidor.', logTail: 'oops',
    });
    const unparsable = scripted([{ code: 0, stdout: 'lixo', stderr: '' }]);
    await expect(ensureService({ ...base, exec: unparsable.exec, bundle: bundle() })).rejects.toMatchObject({
      kind: 'install_failed', message: 'Não foi possível ler o estado do servidor.',
    });
  });

  it('never puts stdout into the error', async () => {
    const s = scripted([missing(), { code: 4, stdout: 'ESCRITORIO_STATUS {"token":"SEGREDO"}\n', stderr: 'e' }]);
    const err = (await ensureService({ ...base, exec: s.exec, bundle: bundle() }).catch((e: unknown) => e)) as InstallError;
    expect(`${err.message} ${err.logTail}`).not.toContain('SEGREDO');
  });

  it('treats a remote Permission denied as a script failure, not auth', async () => {
    const s = scripted([missing(), { code: 4, stdout: 'ESCRITORIO_ERROR install_failed sem permissão\n', stderr: 'mkdir: Permission denied' }]);
    const err = await ensureService({ ...base, exec: s.exec, bundle: bundle() }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstallError);
    expect(err).not.toBeInstanceOf(SshError);
    expect((err as InstallError).kind).toBe('install_failed');
  });

  it('reports start_failed when the service did not come up', async () => {
    const down = statusOut(status({ running: false, server: null }));
    const s = scripted([missing(), { ...down, stderr: 'service.log: erro' }]);
    await expect(ensureService({ ...base, exec: s.exec, bundle: bundle() })).rejects.toMatchObject({
      kind: 'start_failed', message: 'O serviço não iniciou no servidor.', logTail: 'service.log: erro',
    });
  });

  it('propagates auth_failed from ssh untouched', async () => {
    const denied = scripted([{ code: 255, stdout: '', stderr: 'srv: Permission denied (publickey,password).' }]);
    const err = await ensureService({ ...base, exec: denied.exec, bundle: bundle() }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SshError);
    expect((err as SshError).kind).toBe('auth_failed');

    const original = new SshError('auth_failed', 'Senha recusada', 'x');
    const thrown = scripted([original]);
    await expect(ensureService({ ...base, exec: thrown.exec, bundle: bundle() })).rejects.toBe(original);

    const midway = scripted([missing(), { code: 255, stdout: '', stderr: 'ssh: connect to host srv port 22: Connection refused' }]);
    const err2 = await ensureService({ ...base, exec: midway.exec, bundle: bundle() }).catch((e: unknown) => e);
    expect(err2).toBeInstanceOf(SshError);
    expect((err2 as SshError).kind).toBe('unreachable');
  });
});
