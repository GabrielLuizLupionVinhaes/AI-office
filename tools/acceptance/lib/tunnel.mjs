// O túnel do app no passo 8: só o ssh.exe que o próprio app abriu nesta execução pode ser encerrado. As sessões do
// VS Code (`ssh.exe -T -D <porta> <host> sh`) e qualquer outro ssh.exe (de outro app, da ferramenta de linha de
// comando, de outro usuário) nunca entram.
import { execFile } from 'node:child_process';

/** Os dois jeitos de o caminho aparecer na linha de comando (o app passa com `/`), em minúsculas. */
function pathForms(file) {
  const lower = file.toLowerCase();
  return [...new Set([lower.replaceAll('\\', '/'), lower.replaceAll('/', '\\')])];
}

/** O caminho aparece inteiro: depois dele só aspas, barra de escape, espaço ou o fim (não `known_hosts2`). */
export function containsPath(commandLine, file) {
  if (typeof commandLine !== 'string' || typeof file !== 'string' || file === '') return false;
  const cmd = commandLine.toLowerCase();
  for (const form of pathForms(file)) {
    let at = cmd.indexOf(form);
    while (at !== -1) {
      const next = cmd[at + form.length];
      if (next === undefined || next === '"' || next === "'" || next === '\\' || /\s/.test(next)) return true;
      at = cmd.indexOf(form, at + 1);
    }
  }
  return false;
}

/**
 * O processo é o túnel do app desta execução: um `ssh.exe` com `-N`, `-L 127.0.0.1:` e o `known_hosts` da pasta
 * temporária do aceite. Puro (os testes passam linhas de comando).
 */
export function isAppTunnel(proc, knownHostsFile) {
  if (!proc || typeof proc.commandLine !== 'string' || typeof knownHostsFile !== 'string' || knownHostsFile === '') {
    return false;
  }
  if (typeof proc.name !== 'string' || proc.name.toLowerCase() !== 'ssh.exe') return false;
  const cmd = proc.commandLine;
  // `-N` exato (maiúsculo: `-n` é outra opção do ssh), como argumento separado.
  if (!/(?:^|\s)-N(?=\s|$)/.test(cmd)) return false;
  if (!/(?:^|\s)-L\s+"?127\.0\.0\.1:\d+:/.test(cmd)) return false;
  return containsPath(cmd, knownHostsFile);
}

/** A lista do PowerShell (`ConvertTo-Json`: nada, um objeto ou uma lista) em `{ pid, name, commandLine }`. */
export function parseProcessList(json) {
  const text = typeof json === 'string' ? json.trim() : '';
  if (text === '') return [];
  const parsed = JSON.parse(text);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list
    .filter((p) => p && typeof p === 'object')
    .map((p) => ({
      pid: Number(p.ProcessId),
      name: typeof p.Name === 'string' ? p.Name : '',
      commandLine: typeof p.CommandLine === 'string' ? p.CommandLine : null,
    }))
    .filter((p) => Number.isInteger(p.pid) && p.pid > 0);
}

/**
 * Qual processo encerrar: só quando há exatamente um túnel do app. Nunca escolhe "o primeiro" de vários.
 * @returns {{ ok: true, pid: number, total: number } | { ok: false, reason: string, total: number, matches: number }}
 */
export function chooseTunnel(processes, knownHostsFile) {
  const matches = processes.filter((p) => isAppTunnel(p, knownHostsFile));
  if (matches.length === 1) return { ok: true, pid: matches[0].pid, total: processes.length };
  return {
    ok: false,
    total: processes.length,
    matches: matches.length,
    reason: matches.length === 0 ? 'nenhum túnel do app encontrado' : `${matches.length} túneis do app (esperado 1)`,
  };
}

const PS_PREFIX = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ';

function powershell(command, env) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_PREFIX + command],
      { env, windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 60_000 },
      (error, stdout) => (error ? reject(new Error(`PowerShell falhou: ${error.message.split('\n')[0]}`)) : resolve(stdout)),
    );
  });
}

/** Os ssh.exe do Windows agora (Get-CimInstance Win32_Process), só leitura. */
export async function listSshProcesses(env) {
  const out = await powershell(
    "Get-CimInstance Win32_Process -Filter \"Name='ssh.exe'\" | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress",
    env,
  );
  return parseProcessList(out);
}

async function processById(pid, env) {
  const out = await powershell(
    `Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}" | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress`,
    env,
  );
  return parseProcessList(out)[0] ?? null;
}

/**
 * Encerra o túnel do app (um só). Confere de novo o mesmo PID logo antes de encerrar (o PID poderia ter sido
 * reutilizado). Nunca encerra outro processo.
 */
export async function killAppTunnel(knownHostsFile, env) {
  const list = await listSshProcesses(env);
  const choice = chooseTunnel(list, knownHostsFile);
  if (!choice.ok) return choice;
  const again = await processById(choice.pid, env);
  if (!again || !isAppTunnel(again, knownHostsFile)) {
    return { ok: false, total: choice.total, matches: 0, reason: 'o túnel mudou antes de ser encerrado' };
  }
  process.kill(choice.pid);
  return { ok: true, pid: choice.pid, total: choice.total };
}
