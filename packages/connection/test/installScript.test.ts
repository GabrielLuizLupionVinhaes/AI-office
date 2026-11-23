import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildServiceBundle, NODE_VERSION, parseStatusOutput, readRemoteScript, type RemoteStatus } from '../src/bundle.js';

// Roda o install.sh de verdade num HOME temporário: uname, ldd, setsid e curl são stubs, o Node e o npm são
// falsos e o serviço falso é um bash com o argv do serviço de verdade (`node service.mjs`, via exec -a). Nada
// sai da pasta temporária e nada usa a rede: os proxies apontam para uma porta morta caso algo escape dos stubs.

const V1 = '0.1.0+aaaa1111';
const V2 = '0.1.0+bbbb2222';
const TOKEN = 'ab'.repeat(32);
const DEAD_PROXY = 'http://127.0.0.1:9';
const NODE_FOLDER = `node-${NODE_VERSION}-linux-x64`;

/** A pasta como o bash a vê (/tmp/... no Git Bash), ou null sem um bash que a enxergue com /proc e xz. */
function bashView(dir: string): string | null {
  const r = spawnSync('bash', [
    '-c', 'cd "$1" 2>/dev/null && [ -r /proc/self/cmdline ] && command -v xz >/dev/null && pwd -P',
    '_', dir.replaceAll('\\', '/'),
  ], { encoding: 'utf8', timeout: 30_000 });
  const view = r.status === 0 ? r.stdout.trim() : '';
  return view.startsWith('/') ? view : null;
}

// Git Bash ou Linux. O bash.exe do WSL não enxerga as pastas nem os processos do Windows: pula.
const usable = (() => {
  const probe = mkdtempSync(join(tmpdir(), 'escritorio-probe-'));
  try {
    return bashView(probe) !== null;
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
})();

const FAKE_NODE = [
  '#!/usr/bin/env bash',
  '# node falso: -v imprime a versão fixada; "node service.mjs" vira o serviço falso com o argv do de verdade',
  `if [ "$#" -eq 1 ] && [ "$1" = -v ]; then echo '${NODE_VERSION}'; exit 0; fi`,
  'if [ "$#" -eq 1 ] && [ "$1" = service.mjs ]; then',
  '  echo "$$" >> "$FAKE_DIR/launches"',
  '  exec -a node bash service.mjs',
  'fi',
  'echo "node falso: $*" >&2',
  'exit 1',
  '',
].join('\n');

const FAKE_NPM = [
  '#!/usr/bin/env bash',
  'echo "npm falso: $*"',
  'echo "$*" >> "$FAKE_DIR/npm"',
  'mkdir -p node_modules',
  '',
].join('\n');

// Roda como "node service.mjs" na pasta do app; grava o server.json depois de FAKE_REGISTER_DELAY segundos
// (ou nunca) e, no TERM, anota se a troca das pastas já tinha acontecido.
const FAKE_SERVICE = [
  'S="$HOME/.escritorio-ia/service"',
  'echo "$$" >> "$FAKE_DIR/started"',
  `ver=$(grep -o '"version": "[^"]*"' package.json | cut -d'"' -f4)`,
  'on_term() {',
  '  if [ -e "$S/app.new" ]; then echo "$$ antes" >> "$FAKE_DIR/terms"; else echo "$$ depois" >> "$FAKE_DIR/terms"; fi',
  '  if [ "$FAKE_STUBBORN" = 1 ]; then return 0; fi',
  `  if [ "$(grep -o '"pid":[0-9]*' "$S/server.json" 2>/dev/null | cut -d: -f2)" = "$$" ]; then rm -f "$S/server.json"; fi`,
  '  exit 0',
  '}',
  'trap on_term TERM',
  'ticks=0',
  'while :; do',
  '  if [ "$FAKE_REGISTER_DELAY" != never ] && [ "$ticks" -eq "$((FAKE_REGISTER_DELAY * 5))" ]; then',
  `    printf '{"pid":%s,"port":45678,"token":"%s","serviceVersion":"%s","protocolVersion":1}' "$$" "$FAKE_TOKEN" "$ver" > "$S/.server.tmp"`,
  '    mv "$S/.server.tmp" "$S/server.json"',
  '  fi',
  '  sleep 0.2',
  '  ticks=$((ticks + 1))',
  'done',
  '',
].join('\n');

const STUBS: Record<string, string> = {
  uname: '#!/usr/bin/env bash\nif [ "$1" = -m ]; then echo "$FAKE_ARCH"; else echo "$FAKE_OS"; fi\n',
  ldd: [
    '#!/usr/bin/env bash',
    `if [ "$FAKE_GLIBC" = none ]; then echo 'musl libc (x86_64)' >&2; exit 1; fi`,
    'echo "ldd (Ubuntu GLIBC $FAKE_GLIBC-0ubuntu3.8) $FAKE_GLIBC"',
    `echo 'Copyright (C) 2022 Free Software Foundation, Inc.'`,
    '',
  ].join('\n'),
  setsid: '#!/usr/bin/env bash\nexec "$@"\n',
  curl: [
    '#!/usr/bin/env bash',
    '# curl falso: entrega os arquivos de $FIXTURES pelo nome da URL e anota os argumentos',
    'echo "$*" >> "$FAKE_DIR/curl"',
    "out=''",
    "url=''",
    'while [ "$#" -gt 0 ]; do',
    '  case "$1" in',
    '    -o) out="$2"; shift 2 ;;',
    '    --connect-timeout | --max-time | --speed-limit | --speed-time) shift 2 ;;',
    '    -*) shift ;;',
    '    *) url="$1"; shift ;;',
    '  esac',
    'done',
    'name=$(basename "$url")',
    'if [ ! -f "$FIXTURES/$name" ]; then echo "curl: (22) 404 $url" >&2; exit 22; fi',
    'cp "$FIXTURES/$name" "$out"',
    '',
  ].join('\n'),
};

function writeExecutable(file: string, text: string): void {
  writeFileSync(file, text, { mode: 0o755 });
}

function lines(file: string): string[] {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((line) => line !== '') : [];
}

async function waitFor(condition: () => boolean, ms = 15_000): Promise<void> {
  for (const end = Date.now() + ms; !condition(); await new Promise((resolve) => setTimeout(resolve, 50))) {
    if (Date.now() > end) throw new Error('tempo esgotado esperando o processo de teste');
  }
}

function alive(pid: string): boolean {
  return spawnSync('bash', ['-c', 'kill -0 "$1" 2>/dev/null', '_', pid]).status === 0;
}

describe.skipIf(!usable)('install.sh', () => {
  let shared = '';
  let sharedView = '';
  const packages: Record<string, Buffer> = {};

  beforeAll(() => {
    shared = mkdtempSync(join(tmpdir(), 'escritorio-install-shared-'));
    sharedView = bashView(shared)!;
    mkdirSync(join(shared, 'stubs'));
    for (const [name, text] of Object.entries(STUBS)) writeExecutable(join(shared, 'stubs', name), text);

    // O tar.xz "oficial" do Node falso e um SHASUMS256.txt certo (good) e outro adulterado (bad).
    mkdirSync(join(shared, 'nodesrc', NODE_FOLDER, 'bin'), { recursive: true });
    writeExecutable(join(shared, 'nodesrc', NODE_FOLDER, 'bin', 'node'), FAKE_NODE);
    writeExecutable(join(shared, 'nodesrc', NODE_FOLDER, 'bin', 'npm'), FAKE_NPM);
    for (const kind of ['good', 'bad']) mkdirSync(join(shared, kind));
    const tarball = `${NODE_FOLDER}.tar.xz`;
    const made = spawnSync('bash', ['-c', 'tar -cJf "$1" -C "$2" "$3"', '_',
      `${sharedView}/good/${tarball}`, `${sharedView}/nodesrc`, NODE_FOLDER]);
    expect(made.status).toBe(0);
    copyFileSync(join(shared, 'good', tarball), join(shared, 'bad', tarball));
    const hash = createHash('sha256').update(readFileSync(join(shared, 'good', tarball))).digest('hex');
    const sums = (x64: string) =>
      `${'1'.repeat(64)}  node-${NODE_VERSION}-linux-arm64.tar.xz\n${x64}  ${tarball}\n`;
    writeFileSync(join(shared, 'good', 'SHASUMS256.txt'), sums(hash));
    writeFileSync(join(shared, 'bad', 'SHASUMS256.txt'), sums('2'.repeat(64)));

    // Os pacotes do serviço saem do buildServiceBundle (o tar.exe no Windows, o tar do sistema fora dele).
    for (const version of [V1, V2]) {
      const dist = join(shared, `dist-${version}`);
      mkdirSync(dist);
      writeFileSync(join(dist, 'service.mjs'), FAKE_SERVICE);
      writeFileSync(join(dist, 'package.json'), JSON.stringify({ name: 'escritorio-ia-service', version }, null, 2) + '\n');
      writeFileSync(join(dist, 'package-lock.json'), '{"lockfileVersion":3}\n');
      const bundle = buildServiceBundle({
        serviceDistDir: dist, outDir: join(shared, 'bundles'),
        tarExe: process.platform === 'win32' ? undefined : 'tar',
      });
      packages[version] = readFileSync(bundle.tarGzPath);
    }
  });

  afterAll(() => {
    if (shared !== '') rmSync(shared, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });

  interface Sandbox {
    root: string; base: string; app: string; fake: string; view: { home: string; fake: string };
    children: ChildProcess[];
  }
  let sandboxes: Sandbox[] = [];

  afterEach(async () => {
    for (const sb of sandboxes) {
      // Só os processos que este teste criou: os pids que o serviço falso e os decoys anotaram.
      const pids = [...new Set([...lines(join(sb.fake, 'started')), ...lines(join(sb.fake, 'launches'))])];
      if (pids.length > 0) spawnSync('bash', ['-c', 'kill -9 "$@" 2>/dev/null; exit 0', '_', ...pids]);
      for (const child of sb.children) child.kill();
      await waitFor(() => pids.every((pid) => !alive(pid)));
      // No Windows a pasta atual de um processo que acabou de morrer (ou um arquivo que o antivírus está lendo)
      // ainda fica presa por um instante.
      for (const end = Date.now() + 15_000; ;) {
        try {
          rmSync(sb.root, { recursive: true, force: true });
          break;
        } catch (error) {
          if (Date.now() > end) throw error;
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      }
    }
    sandboxes = [];
  }, 60_000);

  function sandbox(): Sandbox {
    const root = mkdtempSync(join(tmpdir(), 'escritorio-install-'));
    const view = bashView(root)!;
    const sb: Sandbox = {
      root, base: join(root, 'home', '.escritorio-ia'), app: join(root, 'home', '.escritorio-ia', 'service', 'app'),
      fake: join(root, 'fake'), view: { home: `${view}/home`, fake: `${view}/fake` }, children: [],
    };
    mkdirSync(join(root, 'home'));
    mkdirSync(sb.fake);
    sandboxes.push(sb);
    return sb;
  }

  /** Runtime e app já instalados, como depois de uma instalação anterior. */
  function preinstall(sb: Sandbox, version: string): void {
    const bin = join(sb.base, 'runtime', 'node', 'bin');
    mkdirSync(bin, { recursive: true });
    writeExecutable(join(bin, 'node'), FAKE_NODE);
    writeExecutable(join(bin, 'npm'), FAKE_NPM);
    mkdirSync(sb.app, { recursive: true });
    writeFileSync(join(sb.app, 'service.mjs'), FAKE_SERVICE);
    writeFileSync(join(sb.app, 'package.json'), JSON.stringify({ name: 'escritorio-ia-service', version }, null, 2) + '\n');
    writeFileSync(join(sb.app, 'package-lock.json'), '{"lockfileVersion":3}\n');
  }

  function env(sb: Sandbox, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    return {
      ...process.env,
      HOME: sb.view.home, STUBS: `${sharedView}/stubs`, FIXTURES: `${sharedView}/good`, FAKE_DIR: sb.view.fake,
      FAKE_TOKEN: TOKEN, FAKE_OS: 'Linux', FAKE_ARCH: 'x86_64', FAKE_GLIBC: '2.35', FAKE_REGISTER_DELAY: '0',
      FAKE_STUBBORN: '', INSTALL_SH: readRemoteScript('install.sh'),
      https_proxy: DEAD_PROXY, HTTPS_PROXY: DEAD_PROXY, http_proxy: DEAD_PROXY, HTTP_PROXY: DEAD_PROXY,
      all_proxy: DEAD_PROXY, ALL_PROXY: DEAD_PROXY, no_proxy: '', NO_PROXY: '',
      ...extra,
    };
  }

  /** Roda o install.sh como o app roda (`bash -c '<script>' install <args>`), com os stubs na frente do PATH. */
  function install(sb: Sandbox, args: string[], opts: { input?: Buffer; env?: Record<string, string> } = {}) {
    const r = spawnSync('bash', ['-c', 'PATH="$STUBS:$PATH"; exec bash -c "$INSTALL_SH" install "$@"', 'install', ...args], {
      input: opts.input ?? Buffer.alloc(0), env: env(sb, opts.env), timeout: 120_000,
    });
    return { code: r.status, stdout: r.stdout.toString('utf8'), stderr: r.stderr.toString('utf8') };
  }

  /** O status da única linha do stdout (o stdout só leva linhas de protocolo). */
  function statusOf(stdout: string): RemoteStatus {
    expect(stdout.trim().split('\n')).toHaveLength(1);
    return parseStatusOutput(stdout);
  }

  function registeredPid(sb: Sandbox): string | null {
    const file = join(sb.base, 'service', 'server.json');
    return existsSync(file) ? (/"pid":(\d+)/.exec(readFileSync(file, 'utf8'))?.[1] ?? null) : null;
  }

  /** Um bash vivo na pasta dada, com argv[0] e os argumentos dados (exec -a); devolve o pid que ele anotou. */
  async function startProcess(sb: Sandbox, argv0: string, bashArgs: string[], extra: Record<string, string> = {},
    cwd = sb.app): Promise<string> {
    const started = join(sb.fake, 'started');
    const before = lines(started).length;
    sb.children.push(spawn('bash', ['-c', 'name="$1"; shift; exec -a "$name" bash "$@"', '_', argv0, ...bashArgs], {
      cwd, env: env(sb, extra), stdio: 'ignore',
    }));
    await waitFor(() => lines(started).length > before);
    return lines(started)[before]!;
  }

  it('installs from scratch: bounded download of the pinned node, SHASUMS256 check, npm ci and start', () => {
    const sb = sandbox();
    const r = install(sb, [V1], { input: packages[V1] });
    expect(r.code, r.stdout).toBe(0);
    const status = statusOf(r.stdout);
    expect(status).toMatchObject({ runtimeVersion: NODE_VERSION, installedVersion: V1, running: true, activeTurns: null });
    expect(status.server).toEqual({ port: 45678, token: TOKEN, serviceVersion: V1 });
    const downloads = lines(join(sb.fake, 'curl'));
    expect(downloads).toHaveLength(2);
    for (const args of downloads) {
      expect(args).toContain('-fsSL');
      expect(args).toContain('--connect-timeout 30 --max-time 900 --speed-limit 1024 --speed-time 60');
    }
    expect(downloads[0]).toMatch(new RegExp(`https://nodejs\\.org/dist/${NODE_VERSION}/${NODE_FOLDER}\\.tar\\.xz$`));
    expect(downloads[1]).toMatch(new RegExp(`https://nodejs\\.org/dist/${NODE_VERSION}/SHASUMS256\\.txt$`));
    expect(lines(join(sb.fake, 'npm'))).toEqual([
      'ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error --fetch-timeout=60000 --fetch-retries=2',
    ]);
    expect(r.stderr).toContain('npm falso: ci'); // o stdout do npm foi para o stderr
    expect(lines(join(sb.fake, 'launches'))).toHaveLength(1);
    expect(existsSync(join(sb.base, 'tmp'))).toBe(false);
  }, 120_000);

  it('--start-only never launches a second instance while one is still starting', async () => {
    const sb = sandbox();
    preinstall(sb, V1);
    // Uma partida anterior que ainda não gravou o server.json (o install.sh dela já desistiu de esperar).
    const starting = await startProcess(sb, 'node', ['service.mjs'], { FAKE_REGISTER_DELAY: '3' });
    const r = install(sb, ['--start-only']);
    expect(r.code, r.stdout).toBe(0);
    expect(statusOf(r.stdout)).toMatchObject({ running: true, installedVersion: V1 });
    expect(lines(join(sb.fake, 'launches'))).toEqual([]);
    expect(registeredPid(sb)).toBe(starting);
  }, 120_000);

  it('an update stops an instance that has not registered yet before swapping the folders', async () => {
    const sb = sandbox();
    preinstall(sb, V1);
    const starting = await startProcess(sb, 'node', ['service.mjs'], { FAKE_REGISTER_DELAY: 'never' });
    const r = install(sb, [V2], { input: packages[V2] });
    // TERM antes da troca, e a instância morreu (no Linux ela iria para app.old e seguiria viva).
    expect(lines(join(sb.fake, 'terms'))).toEqual([`${starting} antes`]);
    expect(alive(starting)).toBe(false);
    expect(r.code, r.stdout).toBe(0);
    expect(statusOf(r.stdout)).toMatchObject({ running: true, installedVersion: V2 });
    expect(lines(join(sb.fake, 'launches'))).toHaveLength(1);
    expect(registeredPid(sb)).not.toBe(starting);
    expect(readFileSync(join(sb.base, 'service', 'app.old', 'package.json'), 'utf8')).toContain(V1);
  }, 120_000);

  /** Processos com um argumento service.mjs na pasta do app que não são `node service.mjs`; o do vim fica
   *  com o pid do server.json velho (o número passou a ele). */
  async function decoys(sb: Sandbox): Promise<{ vim: string; all: string[] }> {
    const quiet = { FAKE_REGISTER_DELAY: 'never' };
    const vim = await startProcess(sb, 'vim', ['service.mjs'], quiet); // `vim service.mjs` aberto na pasta do app
    const extraArgs = await startProcess(sb, 'node', ['--norc', 'service.mjs'], quiet); // node com outro argv
    const before = lines(join(sb.fake, 'started')).length;
    sb.children.push(spawn('bash', ['-c', 'echo $$ >> "$FAKE_DIR/started"; while :; do sleep 0.2; done', 'service.mjs'], {
      cwd: sb.app, env: env(sb), stdio: 'ignore',
    }));
    await waitFor(() => lines(join(sb.fake, 'started')).length > before);
    const shell = lines(join(sb.fake, 'started'))[before]!;
    writeFileSync(join(sb.base, 'service', 'server.json'),
      `{"pid":${vim},"port":1,"token":"ff","serviceVersion":"velho","protocolVersion":1}`);
    return { vim, all: [vim, extraArgs, shell] };
  }

  it('never signals a process with a service.mjs argument in the app dir that is not node service.mjs', async () => {
    const sb = sandbox();
    preinstall(sb, V1);
    const { vim, all } = await decoys(sb);
    const r = install(sb, [V2], { input: packages[V2] });
    expect(lines(join(sb.fake, 'terms'))).toEqual([]);
    for (const pid of all) expect(alive(pid)).toBe(true);
    if (process.platform === 'win32') {
      // No Windows a pasta atual de um processo vivo não pode ser renomeada: com eles lá dentro, a troca falha
      // e nada é trocado. No Linux a troca acontece e o serviço novo sobe.
      expect(r.code, r.stdout).toBe(4);
      expect(r.stdout).toBe('ESCRITORIO_ERROR install_failed falha inesperada (troca das pastas)\n');
      expect(readFileSync(join(sb.app, 'package.json'), 'utf8')).toContain(V1);
    } else {
      expect(r.code, r.stdout).toBe(0);
      expect(statusOf(r.stdout)).toMatchObject({ running: true, installedVersion: V2 });
      expect(registeredPid(sb)).not.toBe(vim);
    }
  }, 120_000);

  it('--start-only does not mistake such a process for the running service', async () => {
    const sb = sandbox();
    preinstall(sb, V1);
    const { vim, all } = await decoys(sb);
    const r = install(sb, ['--start-only']);
    expect(r.code, r.stdout).toBe(0);
    expect(statusOf(r.stdout)).toMatchObject({ running: true, installedVersion: V1 });
    expect(statusOf(r.stdout).server).toEqual({ port: 45678, token: TOKEN, serviceVersion: V1 });
    expect(lines(join(sb.fake, 'launches'))).toHaveLength(1);
    expect(registeredPid(sb)).not.toBe(vim);
    expect(lines(join(sb.fake, 'terms'))).toEqual([]);
    for (const pid of all) expect(alive(pid)).toBe(true);
  }, 120_000);

  it('fails without touching anything when server.json has an unreadable pid', () => {
    const sb = sandbox();
    preinstall(sb, V1);
    const serverJson = join(sb.base, 'service', 'server.json');
    writeFileSync(serverJson, '{"pid":"abc"}');
    const r = install(sb, [V2], { input: packages[V2] });
    expect(r.code, r.stdout).toBe(4);
    expect(r.stdout).toBe('ESCRITORIO_ERROR install_failed pid ilegível no server.json\n');
    expect(readFileSync(serverJson, 'utf8')).toBe('{"pid":"abc"}');
    expect(readFileSync(join(sb.app, 'package.json'), 'utf8')).toContain(V1);
    expect(lines(join(sb.fake, 'launches'))).toEqual([]);
  }, 120_000);

  it('refuses a package whose version is not the one asked for', () => {
    const sb = sandbox();
    preinstall(sb, V1);
    const r = install(sb, ['0.1.0+cccc3333'], { input: packages[V2] });
    expect(r.code, r.stdout).toBe(4);
    expect(r.stdout).toBe('ESCRITORIO_ERROR install_failed pacote corrompido\n');
    expect(readFileSync(join(sb.app, 'package.json'), 'utf8')).toContain(V1);
    expect(lines(join(sb.fake, 'launches'))).toEqual([]);
  }, 120_000);

  it('refuses a node download that does not match SHASUMS256.txt', () => {
    const sb = sandbox();
    const r = install(sb, [V1], { input: packages[V1], env: { FIXTURES: `${sharedView}/bad` } });
    expect(r.code, r.stdout).toBe(4);
    expect(r.stdout).toBe(`ESCRITORIO_ERROR install_failed ${NODE_FOLDER}.tar.xz não confere com o SHASUMS256.txt\n`);
    expect(existsSync(join(sb.base, 'runtime', 'node'))).toBe(false);
  }, 120_000);

  it('refuses an unsupported server with code 3 before writing anything', () => {
    const sb = sandbox();
    const servers: Record<string, string>[] = [
      { FAKE_ARCH: 'armv7l' }, { FAKE_GLIBC: '2.27' }, { FAKE_GLIBC: 'none' }, { FAKE_OS: 'Darwin' },
    ];
    for (const extra of servers) {
      const r = install(sb, [V1], { input: packages[V1], env: extra });
      expect(r.code, r.stdout).toBe(3);
      expect(r.stdout).toMatch(/^ESCRITORIO_ERROR unsupported \S.*\n$/);
    }
    expect(existsSync(sb.base)).toBe(false);
  }, 120_000);
});
