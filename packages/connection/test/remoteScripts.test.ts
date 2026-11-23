import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NODE_VERSION, parseStatusOutput, readRemoteScript, type RemoteStatus } from '../src/bundle.js';

const SCRIPTS = ['status.sh', 'install.sh'] as const;
const COMMON_START = '# >>> bloco comum (igual em status.sh e install.sh)';
const COMMON_END = '# <<< bloco comum';
const STATUS_ERROR = 'Resposta de status inválida do servidor';
const TOKEN = 'ab'.repeat(32);

// Git Bash, Linux ou WSL com distribuição. O bash.exe do WSL sem distribuição falha aqui: os testes que
// precisam do bash são pulados.
const hasBash = spawnSync('bash', ['-c', 'exit 0'], { timeout: 30_000 }).status === 0;

/** O texto entre os marcadores do bloco comum (cada marcador aparece uma vez). */
function commonBlock(script: string): string {
  const start = script.indexOf(COMMON_START);
  const end = script.indexOf(COMMON_END);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(script.indexOf(COMMON_START, start + 1)).toBe(-1);
  expect(end).toBeGreaterThan(start);
  return script.slice(start + COMMON_START.length, end);
}

/** A linha sem o comentário do fim (`#` depois de espaço e fora de aspas). */
function stripComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote !== null) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"') i++;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '\\') i++;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]!))) return line.slice(0, i);
  }
  return line;
}

/** As linhas de código do script, sem comentários. */
function codeLines(script: string): string[] {
  return script.split('\n').map(stripComment).filter((line) => line.trim() !== '');
}

// > >> >| &> e N> com o alvo; as duplicações (>&2, 2>&1, 9>&-) ficam de fora.
const REDIRECT = /(?<![<>\d])(?:&|\d*)(?:>>|>\|?)(?!&)\s*("[^"]*"|'[^']*'|[^\s;|&)]+)/g;
const FILE_COMMAND = /(?:^|[;&|({!]|\bthen|\bdo|\belse)\s*(?:rm|mv|mkdir|cp|ln|touch)\s+([^;&|)]*)/g;

/** Tudo em que o script escreve: redirecionamentos, argumentos de rm/mv/mkdir/cp/ln/touch, -o do curl,
 *  -O do wget, -C do tar e o cache do npm. */
function writeTargets(script: string): string[] {
  const targets: string[] = [];
  for (const line of codeLines(script)) {
    for (const m of line.matchAll(REDIRECT)) targets.push(m[1]!);
    for (const m of line.matchAll(FILE_COMMAND)) {
      for (const arg of m[1]!.trim().split(/\s+/)) {
        if (arg !== '' && !arg.startsWith('-') && !/^\d*[<>]/.test(arg)) targets.push(arg);
      }
    }
    if (/\bcurl\b/.test(line)) for (const m of line.matchAll(/\s-o\s+(\S+)/g)) targets.push(m[1]!);
    if (/\bwget\b/.test(line)) for (const m of line.matchAll(/\s-q?O\s+(\S+)/g)) targets.push(m[1]!);
    if (/\btar\b/.test(line)) for (const m of line.matchAll(/\s-C\s+(\S+)/g)) targets.push(m[1]!);
    for (const m of line.matchAll(/\bnpm_config_cache=(\S+)/g)) targets.push(m[1]!);
  }
  return targets;
}

const INSIDE = /^(?:"\$BASE(?:\/|"|$)|"?\$HOME\/\.escritorio-ia(?:\/|"|$))/;
function outsideTargets(targets: string[]): string[] {
  return targets.filter((target) => target !== '/dev/null' && !INSIDE.test(target));
}

function status(overrides: Partial<RemoteStatus> = {}): RemoteStatus {
  return {
    os: 'Linux', arch: 'x86_64', glibc: '2.35', runtimeVersion: null, installedVersion: null,
    running: false, server: null, activeTurns: null, ...overrides,
  };
}

describe('remote scripts', () => {
  const dirs: string[] = [];
  const children: ChildProcess[] = [];
  afterEach(() => {
    for (const child of children.splice(0)) {
      child.stdin?.end();
      child.kill();
    }
    // No Windows a pasta atual de um processo fica presa até ele sair.
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });

  /** Um HOME vazio numa pasta temporária, com / (o bash pode ser o Git Bash ou o do WSL). */
  function tempHome(): { dir: string; home: string } {
    const dir = mkdtempSync(join(tmpdir(), 'escritorio-home-'));
    dirs.push(dir);
    return { dir, home: dir.replaceAll('\\', '/') };
  }

  /** Se o bash enxerga a pasta (o do WSL não vê os caminhos C:/ do Windows) e, se pedido, o /proc. */
  function bashSees(home: string, needsProc = false): boolean {
    const check = needsProc ? '[ -d "$1" ] && [ -r /proc/self/cmdline ]' : '[ -d "$1" ]';
    return spawnSync('bash', ['-c', check, '_', home]).status === 0;
  }

  /** Roda o status.sh como o app roda (`bash -s`, script pelo stdin) e devolve o stdout. */
  function runStatus(home: string): string {
    return execFileSync('bash', ['-s'], {
      input: `HOME='${home}'\n${readRemoteScript('status.sh')}`, encoding: 'utf8', timeout: 60_000,
    });
  }

  it.skipIf(!hasBash)('both scripts pass bash -n', () => {
    for (const name of SCRIPTS) {
      execFileSync('bash', ['-n'], { input: readRemoteScript(name), stdio: ['pipe', 'pipe', 'pipe'] });
    }
  });

  it('remote scripts use LF line endings only', () => {
    for (const name of SCRIPTS) expect(readRemoteScript(name)).not.toContain('\r');
  });

  it('install.sh carries the same common block as status.sh', () => {
    const fromStatus = commonBlock(readRemoteScript('status.sh'));
    expect(fromStatus.trim()).not.toBe('');
    expect(commonBlock(readRemoteScript('install.sh'))).toBe(fromStatus);
  });

  it('install.sh pins node v24.22.3 and verifies SHASUMS256', () => {
    const install = readRemoteScript('install.sh');
    expect(install).toContain(`NODE_VERSION='${NODE_VERSION}'`);
    expect(install.match(/\bv\d+\.\d+\.\d+\b/g)).toEqual([NODE_VERSION]); // nenhuma outra versão do Node
    expect(install).toContain('NODE_DIST="https://nodejs.org/dist/$NODE_VERSION"');
    expect(install).toContain("x86_64) NODE_ARCH='x64'");
    expect(install).toContain("aarch64) NODE_ARCH='arm64'");
    expect(install).toContain('file="node-$NODE_VERSION-linux-$NODE_ARCH.tar.xz"');
    expect(install).toContain('-o "$BASE/tmp/$file" "$NODE_DIST/$file"');
    expect(install).toContain('-o "$BASE/tmp/SHASUMS256.txt" "$NODE_DIST/SHASUMS256.txt"');
    expect(install).toContain('-qO "$BASE/tmp/SHASUMS256.txt" "$NODE_DIST/SHASUMS256.txt"');
    expect(install).toContain('grep -q " $file\\$" "$BASE/tmp/SHASUMS256.txt"');
    expect(install).toContain('(cd "$BASE/tmp" && grep " $file\\$" SHASUMS256.txt | sha256sum -c -)');
    expect(install).toContain('if [ "$(runtime_version)" = "$NODE_VERSION" ]; then');
  });

  it('install.sh bounds every download and keeps curl and wget state under "$BASE"', () => {
    const code = codeLines(readRemoteScript('install.sh'));
    // Um download parado seguraria a trava da instalação para sempre. O -q (primeiro argumento) faz o curl
    // ignorar o ~/.curlrc do root, que todos editam: --hsts, --cookie-jar ou --trace gravariam fora de "$BASE".
    const curls = code.filter((line) => /\bcurl -/.test(line));
    expect(curls).toHaveLength(2);
    for (const line of curls) {
      expect(line).toContain('curl -q -fsSL --connect-timeout 30 --max-time 900 --speed-limit 1024 --speed-time 60 -o "$BASE/tmp/');
    }
    // O wget grava o HSTS (o nodejs.org manda HSTS) no ~/.wget-hsts; o Wget2, em $XDG_DATA_HOME/wget.
    const wgets = code.filter((line) => /\bwget -/.test(line));
    expect(wgets).toHaveLength(2);
    for (const line of wgets) {
      expect(line).toMatch(/^\s*HOME="\$BASE\/tmp" XDG_DATA_HOME="\$BASE\/tmp" wget --timeout=30 --tries=2 -qO "\$BASE\/tmp\//);
    }
    expect(code.filter((line) => /\bnpm ci --/.test(line))).toEqual([
      expect.stringContaining('npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error --fetch-timeout=60000 --fetch-retries=2)'),
    ]);
  });

  it("install.sh scans /proc by the private node's executable without touching other processes' folders", () => {
    const install = readRemoteScript('install.sh');
    const start = install.indexOf('scan_service_pids() {');
    expect(start).toBeGreaterThan(-1);
    const scan = install.slice(start, install.indexOf('\n}\n', start));
    // O primeiro filtro é o executável, um binário de "$BASE/runtime" (o comm não serve: no Node 24 ele é
    // "MainThread"), pelo readlink do link mágico, sem I/O na montagem do processo nem a memória dele.
    expect(scan).toContain('runtime_dir="$(cd "$BASE/runtime" 2>/dev/null && pwd -P)" || return 0');
    expect(scan).toContain('[ -n "$runtime_dir" ] || return 0');
    expect(scan).toContain('exe="$(readlink "$entry/exe" 2>/dev/null)" || continue');
    expect(scan).toContain('case "$exe" in "$runtime_dir"/*) ;; *) continue ;; esac');
    expect(scan.indexOf('"$runtime_dir"/*')).toBeLessThan(scan.indexOf('is_our_service'));
    // Nada de stat ou -ef no cwd de outro processo (numa montagem parada isso travaria, com a trava na mão), e
    // nem comm, stat ou cmdline na varredura: o cwd e o cmdline só aparecem na checagem completa.
    for (const banned of ['cwd', 'comm', '/stat', 'cmdline', '-ef']) expect(scan).not.toContain(banned);
    expect(codeLines(install).join('\n')).not.toMatch(/\s-ef\s|\/comm\b|\/stat\b/);
    const block = commonBlock(install);
    expect(block.indexOf('readlink "/proc/$pid/cwd"')).toBeLessThan(block.indexOf('"/proc/$pid/cmdline"'));
  });

  it('install.sh starts the service in a subshell with setsid nohup and stdin from /dev/null', () => {
    const install = readRemoteScript('install.sh');
    const starts = install.split('\n').filter((line) => line.includes('setsid nohup node service.mjs'));
    expect(starts).toHaveLength(1);
    const start = starts[0]!;
    expect(start).toMatch(/^\s*cd "\$BASE\/service\/app" && \(/);
    expect(start).toContain('PATH="$BASE/runtime/node/bin:$PATH" setsid nohup node service.mjs');
    expect(start).toContain('>> "$BASE/service/logs/service.log" 2>&1 < /dev/null');
    expect(start).toMatch(/ &\)/); // em segundo plano, dentro do subshell
    expect(start).toContain('9>&-'); // o serviço não herda a trava da instalação
    expect(install).toContain('mkdir -p "$BASE/service/logs"');
  });

  it('scripts only treat a pid as the service when cmdline has service.mjs and cwd is the app dir', () => {
    for (const name of SCRIPTS) {
      const block = commonBlock(readRemoteScript(name));
      expect(block).toContain('matches "$PID_RE" "$pid" || return 1');
      expect(block).toContain('kill -0 "$pid" 2>/dev/null || return 1');
      expect(block).toContain('app_dir="$(cd "$BASE/service/app" 2>/dev/null && pwd -P)" || return 1');
      expect(block).toContain('proc_cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null)" || return 1');
      expect(block).toContain('[ -n "$app_dir" ] && [ -n "$proc_cwd" ] && [ "$proc_cwd" = "$app_dir" ] || return 1');
      expect(block).toContain('< "/proc/$pid/cmdline"');
      // O argv exato da partida: `node service.mjs` (um `vim service.mjs` na pasta do app não passa).
      expect(block).toContain('[ "$count" -eq 2 ] || return 1');
      expect(block).toContain('case "$first" in node | */node) ;; *) return 1 ;; esac');
      expect(block).toContain('case "$second" in service.mjs | */service.mjs) ;; *) return 1 ;; esac');
      expect(block).toContain('if [ -n "$pid" ] && is_our_service "$pid"; then');
    }
    const install = codeLines(readRemoteScript('install.sh')).join('\n');
    // A varredura do /proc também acha uma instância que ainda não gravou o server.json.
    expect(install).toContain('for entry in /proc/[1-9]*; do');
    expect(install).toContain('if is_our_service "$pid"; then SERVICE_PIDS+=("$pid"); fi');
    // O único sinal que o install.sh manda é TERM, logo depois da checagem de identidade do mesmo pid.
    expect(install.match(/\bkill\b(?! -0 )[^\n]*/g)).toEqual(['kill -TERM "$target" 2>/dev/null || true']);
    expect(install).toMatch(/if is_our_service "\$target"; then\n\s*kill -TERM "\$target"/);
    expect(install).not.toMatch(/\b(pkill|killall)\b|kill\s+-(9|KILL|SIGKILL)\b/);
  });

  it('scripts only write under ~/.escritorio-ia', () => {
    // O verificador acha escritas fora da pasta (senão este teste passaria sem olhar nada).
    const probe = [
      'echo x > /tmp/y', 'rm -rf "$HOME/x"', 'mv "$BASE/a" /etc/b', 'mkdir -p "$BASEX/z"',
      'curl -fsSL -o /tmp/n url', 'tar -xf a -C /opt', 'echo ok >&2 2>/dev/null', 'x=1; rm -f "$BASE/ok"',
      'echo "# não é comentário" &> /var/log/x', 'npm_config_cache=/root/.npm npm ci',
    ].join('\n');
    expect(outsideTargets(writeTargets(probe))).toEqual([
      '/tmp/y', '"$HOME/x"', '/etc/b', '"$BASEX/z"', '/tmp/n', '/opt', '/var/log/x', '/root/.npm',
    ]);

    const install = writeTargets(readRemoteScript('install.sh'));
    expect(install.length).toBeGreaterThan(20);
    expect(outsideTargets(install)).toEqual([]);
    // O status.sh só lê.
    expect(writeTargets(readRemoteScript('status.sh')).filter((target) => target !== '/dev/null')).toEqual([]);
    for (const name of SCRIPTS) {
      const code = codeLines(readRemoteScript(name)).join('\n');
      // "$BASE" é sempre a pasta do app no HOME (ou vazio, no status.sh sem HOME).
      const assignments = [...code.matchAll(/\bBASE=(\S*)/g)].map((m) => m[1]);
      expect(assignments.length).toBeGreaterThan(0);
      for (const value of assignments) expect(["''", '"$HOME/.escritorio-ia"']).toContain(value);
      // Nada de sistema, usuários, chaves ou permissões alheias.
      expect(code).not.toMatch(/\b(sudo|chmod|chown|tee|dd|truncate|find|xargs|systemctl|useradd|usermod|passwd|crontab)\b|sed -i|authorized_keys|sshd|\.ssh\b/);
    }
  });

  it('parseStatusOutput reads the ESCRITORIO_STATUS line and ignores other output', () => {
    const old = status();
    const live = status({
      arch: 'aarch64', runtimeVersion: NODE_VERSION, installedVersion: '0.1.0+abcdef12', running: true,
      server: { port: 45678, token: TOKEN, serviceVersion: '0.1.0+abcdef12' }, activeTurns: 0,
    });
    const stdout = [
      'Bem-vindo ao servidor', // saída do login, de um .bashrc ou do npm
      `ESCRITORIO_STATUS ${JSON.stringify(old)}`,
      'npm notice algo',
      `ESCRITORIO_STATUS ${JSON.stringify({ ...live, extra: 'ignorado' })}`,
      'ESCRITORIO_STATUSX {}',
      '',
    ].join('\r\n');
    expect(parseStatusOutput(stdout)).toStrictEqual(live);
    expect(parseStatusOutput(`ESCRITORIO_STATUS ${JSON.stringify(old)}`)).toStrictEqual(old);
  });

  it('parseStatusOutput rejects a missing or malformed status line without echoing it', () => {
    const good = status({ running: true, server: { port: 45678, token: TOKEN, serviceVersion: '0.1.0+a' } });
    const bad = [
      '',
      'ESCRITORIO_ERROR install_failed algo',
      `ESCRITORIO_STATUS {"os":"Linux","token":"${TOKEN}"`,
      `ESCRITORIO_STATUS ${JSON.stringify({ ...good, server: { ...good.server, port: '45678' } })}`,
      `ESCRITORIO_STATUS ${JSON.stringify({ ...good, server: { ...good.server, port: 0 } })}`,
      `ESCRITORIO_STATUS ${JSON.stringify({ ...good, running: 'true' })}`,
      `ESCRITORIO_STATUS ${JSON.stringify({ ...good, activeTurns: -1 })}`,
      `ESCRITORIO_STATUS ${JSON.stringify({ ...good, glibc: 2.35 })}`,
      `ESCRITORIO_STATUS ${JSON.stringify({ ...good, os: undefined })}`,
      `ESCRITORIO_STATUS ${JSON.stringify([good])}`,
    ];
    for (const stdout of bad) {
      let message = '';
      try {
        parseStatusOutput(stdout);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toBe(STATUS_ERROR);
    }
  });

  it.skipIf(!hasBash)('status.sh reports an empty installation without aborting', () => {
    const { home } = tempHome();
    const stdout = runStatus(home);
    expect(stdout.trim().split('\n')).toHaveLength(1); // só a linha de protocolo
    const result = parseStatusOutput(stdout);
    expect(result.runtimeVersion).toBeNull();
    expect(result.installedVersion).toBeNull();
    expect(result.server).toBeNull();
    expect(result.activeTurns).toBeNull();
    expect(result.running).toBe(false);
    expect(typeof result.os).toBe('string');
    expect(result.os).not.toBe('');
    expect(typeof result.arch).toBe('string');
    expect(result.arch).not.toBe('');
  });

  it.skipIf(!hasBash)('status.sh keeps reporting with malformed files and a dead pid', (context) => {
    const { dir, home } = tempHome();
    if (!bashSees(home)) context.skip();
    const service = join(dir, '.escritorio-ia', 'service');
    mkdirSync(join(service, 'app'), { recursive: true });
    writeFileSync(join(service, 'app', 'package.json'), '{\n  "name": "x",\n  "version": "0.1.0\\"quebrada"\n}\n');
    writeFileSync(join(service, 'server.json'), `{"pid":12`);
    writeFileSync(join(service, 'state.json'), '{"pid":1,"activeTurns":"2"}');
    let result = parseStatusOutput(runStatus(home));
    expect(result).toMatchObject({ installedVersion: null, running: false, server: null, activeTurns: null });

    // pid que já morreu: o próprio bash que o anotou
    const dead = execFileSync('bash', ['-c', 'echo $$'], { encoding: 'utf8' }).trim();
    writeFileSync(join(service, 'server.json'), `{"pid":${dead},"port":45678,"token":"${TOKEN}","serviceVersion":"0.1.0+a"}`);
    writeFileSync(join(service, 'state.json'), '{"pid":1,"serviceVersion":"0.1.0+a","activeTurns":0007,"agents":1}');
    result = parseStatusOutput(runStatus(home));
    expect(result).toMatchObject({ running: false, server: null, activeTurns: 7 });
  }, 60_000);

  it.skipIf(!hasBash)('status.sh tells our service from a pid reused by another program', async (context) => {
    const { dir, home } = tempHome();
    const app = join(dir, '.escritorio-ia', 'service', 'app');
    const elsewhere = join(dir, 'outro-projeto');
    mkdirSync(app, { recursive: true });
    mkdirSync(elsewhere);
    // O bash precisa enxergar a pasta e o /proc (Git Bash ou Linux; o WSL não vê os processos do Windows).
    if (!bashSees(home, true)) context.skip();
    writeFileSync(join(app, 'package.json'), '{\n  "name": "escritorio-ia-service",\n  "version": "0.1.0+abcdef12"\n}\n');
    writeFileSync(join(dir, '.escritorio-ia', 'service', 'state.json'), '{"pid":1,"activeTurns":2,"agents":1}');
    // O "service.mjs" dos processos de teste: anota o pid e fica vivo lendo o stdin (sem filhos), no máximo 60 s.
    for (const folder of [app, elsewhere]) writeFileSync(join(folder, 'service.mjs'), 'echo $$ > "$PIDFILE"; read -r -t 60 _\n');

    /** Um bash com exatamente o argv dado (exec -a) na pasta dada; devolve o pid dele. */
    async function program(argv: string[], cwd: string): Promise<{ pid: string; child: ChildProcess }> {
      const pidFile = join(dir, `pid-${children.length}`);
      const child = spawn('bash', ['-c', 'name="$1"; shift; exec -a "$name" bash "$@"', '_', ...argv], {
        cwd, env: { ...process.env, PIDFILE: pidFile.replaceAll('\\', '/') }, stdio: ['pipe', 'ignore', 'ignore'],
      });
      children.push(child);
      for (let i = 0; i < 400; i++) {
        const pid = existsSync(pidFile) ? readFileSync(pidFile, 'utf8').trim() : '';
        if (/^\d+$/.test(pid)) return { pid, child };
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('o processo de teste não anotou o pid');
    }
    function statusFor(pid: string): RemoteStatus {
      writeFileSync(join(dir, '.escritorio-ia', 'service', 'server.json'),
        `{"pid":${pid},"port":45678,"token":"${TOKEN}","serviceVersion":"0.1.0+abcdef12","protocolVersion":1}`);
      return parseStatusOutput(runStatus(home));
    }

    const notInApp = await program(['node', 'service.mjs'], elsewhere); // o argv certo, mas em outra pasta
    const vim = await program(['vim', 'service.mjs'], app); // um editor aberto na pasta do app
    const extraArgs = await program(['node', '--norc', 'service.mjs'], app); // outro argv de node
    const shell = await program(['bash', '-c', 'echo $$ > "$PIDFILE"; read -r -t 60 _', 'service.mjs'], app);
    const ours = await program(['node', 'service.mjs'], app);
    const oursWithPaths = await program(['/usr/local/bin/node', `${app.replaceAll('\\', '/')}/service.mjs`], app);

    for (const other of [notInApp, vim, extraArgs, shell]) {
      expect(statusFor(other.pid)).toMatchObject({ running: false, server: null });
    }
    for (const service of [ours, oursWithPaths]) {
      expect(statusFor(service.pid)).toMatchObject({
        installedVersion: '0.1.0+abcdef12', running: true, activeTurns: 2,
        server: { port: 45678, token: TOKEN, serviceVersion: '0.1.0+abcdef12' },
      });
    }

    // O serviço morreu: o pid que ficou no server.json não conta mais.
    const exited = new Promise((resolve) => ours.child.once('exit', resolve));
    ours.child.stdin?.end();
    await exited;
    expect(statusFor(ours.pid)).toMatchObject({ running: false, server: null });
  }, 120_000);
});
