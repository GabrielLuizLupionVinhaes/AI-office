// Spike helper: runs commands on vps-API through the Windows OpenSSH client,
// answering the password prompt with askpass.cmd (password from ESCRITORIO_SSH_PW).
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const SSH_EXE = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe';
export const HOST = 'vps-API';
export const KNOWN_HOSTS = resolve(here, '..', '.state', 'known_hosts');

// Win32-OpenSSH cannot spawn SSH_ASKPASS from a path with spaces or non-ASCII
// characters (CreateProcessW error 2 with the repo path). Copy the helper to a
// plain ASCII folder under %LOCALAPPDATA% and point SSH_ASKPASS there.
function prepareAskpass() {
  const dir = join(process.env.LOCALAPPDATA, 'escritorio-ia-spike');
  if (/[^\x21-\x7e\\]/.test(dir)) {
    throw new Error(`askpass folder must be ASCII without spaces: ${dir}`);
  }
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(here, 'askpass.mjs'), join(dir, 'askpass.mjs'));
  copyFileSync(join(here, 'askpass.cmd'), join(dir, 'askpass.cmd'));
  return join(dir, 'askpass.cmd');
}

// OpenSSH splits option values on whitespace and treats backslashes specially:
// use forward slashes and quote the path (the repo path contains spaces).
const toSshPath = (p) => p.replace(/\\/g, '/');

export function sshBaseArgs() {
  return [
    '-o', 'NumberOfPasswordPrompts=1',
    '-o', 'ConnectTimeout=15',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', `UserKnownHostsFile="${toSshPath(KNOWN_HOSTS)}"`,
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
  ];
}

function sshEnv() {
  if (!process.env.ESCRITORIO_SSH_PW) {
    throw new Error('ESCRITORIO_SSH_PW is not set');
  }
  mkdirSync(dirname(KNOWN_HOSTS), { recursive: true });
  return {
    ...process.env,
    SSH_ASKPASS: prepareAskpass(),
    SSH_ASKPASS_REQUIRE: 'force',
    DISPLAY: 'localhost:0',
  };
}

export function runSsh(command, { stdin, timeoutMs = 120000 } = {}) {
  const env = sshEnv();
  return new Promise((resolvePromise, reject) => {
    const child = spawn(SSH_EXE, [...sshBaseArgs(), HOST, command], { env, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`ssh timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolvePromise({ code: code ?? -1, stdout, stderr });
    });
    if (stdin === undefined) child.stdin.end();
    else if (typeof stdin === 'string' || Buffer.isBuffer(stdin)) child.stdin.end(stdin);
    else stdin.pipe(child.stdin);
  });
}

export function openTunnel(localPort, remotePort) {
  const env = sshEnv();
  const args = [
    ...sshBaseArgs(),
    '-o', 'ExitOnForwardFailure=yes',
    '-N',
    '-L', `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`,
    HOST,
  ];
  return spawn(SSH_EXE, args, { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
}

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export function runRemoteNode(script, args = [], { timeoutMs } = {}) {
  const command =
    'cd ~/.escritorio-ia/spike && PATH=$HOME/.escritorio-ia/runtime/node/bin:$PATH node ' +
    [script, ...args].map(shellQuote).join(' ');
  return runSsh(command, { timeoutMs });
}

async function main(argv) {
  const result =
    argv[0] === '--node'
      ? await runRemoteNode(argv[1], argv.slice(2), { timeoutMs: 600000 })
      : await runSsh(argv.join(' '));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exit(result.code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
