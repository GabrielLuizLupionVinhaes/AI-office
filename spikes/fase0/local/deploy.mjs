// Uploads spikes/fase0/remote/ to ~/.escritorio-ia/spike on vps-API and runs install.sh.
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSsh } from './ssh.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const remoteDir = resolve(here, '..', 'remote');
// Windows bsdtar: Git's GNU tar would read "C:" in -C as a remote host.
const TAR_EXE = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');

const tar = spawn(
  TAR_EXE,
  ['--format=ustar', '-czf', '-', '--exclude=node_modules', '-C', remoteDir, '.'],
  { windowsHide: true },
);
tar.stderr.pipe(process.stderr);

const upload = await runSsh('mkdir -p ~/.escritorio-ia/spike && tar -xzf - -C ~/.escritorio-ia/spike', {
  stdin: tar.stdout,
});
process.stderr.write(upload.stderr);
if (upload.code !== 0) {
  console.error(`upload failed (ssh exit ${upload.code})`);
  process.exit(upload.code || 1);
}

const install = await runSsh('bash ~/.escritorio-ia/spike/install.sh', { timeoutMs: 600000 });
process.stdout.write(install.stdout);
process.stderr.write(install.stderr);
process.exit(install.code);
