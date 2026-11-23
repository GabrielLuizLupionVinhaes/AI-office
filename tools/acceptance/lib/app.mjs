// Abrir e fechar o app empacotado pelo Playwright (Electron), sempre com a janela escondida e a pasta temporária.
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { appEnv, CHROMIUM_ARGS, runPaths, TIMEOUTS } from './config.mjs';

/**
 * A pasta temporária da execução (só ASCII), com o known_hosts já confiável e, no hosts.json, o servidor marcado como
 * "precisa de senha": o app nunca tenta entrar só com a chave no servidor compartilhado.
 */
export function prepareRun(cfg, { seedKnownHosts = true } = {}) {
  fs.mkdirSync(cfg.tempParent, { recursive: true });
  const root = fs.mkdtempSync(path.join(cfg.tempParent, 'escritorio-aceite-'));
  const paths = runPaths(root);
  fs.mkdirSync(paths.appDir, { recursive: true });
  fs.mkdirSync(paths.localAppData, { recursive: true });
  if (seedKnownHosts) fs.copyFileSync(cfg.knownHostsSource, paths.knownHosts);
  fs.writeFileSync(paths.hostsFile, `${JSON.stringify({ [cfg.hostAlias]: { needsPassword: true } })}\n`);
  return paths;
}

/** Apaga a pasta temporária (o Chromium pode demorar a soltar arquivos: tenta algumas vezes). */
export async function removeTemp(root) {
  for (let i = 0; i < 10; i++) {
    try {
      fs.rmSync(root, { recursive: true, force: true });
      if (!fs.existsSync(root)) return true;
    } catch {
      /* tenta de novo */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return !fs.existsSync(root);
}

/**
 * Abre o app e espera o escritório (window.escritorio e a barra de servidores). A animação fica desligada pela
 * preferência "reduzir movimento" (os painéis abrem na hora, sem depender de quadros numa janela invisível).
 */
export async function launchApp(cfg, paths) {
  const { _electron } = await import('playwright-core');
  const app = await _electron.launch({
    executablePath: cfg.exe,
    args: CHROMIUM_ARGS,
    env: appEnv(process.env, paths),
    cwd: path.dirname(cfg.exe),
    timeout: TIMEOUTS.launch,
  });
  try {
    const page = await app.firstWindow({ timeout: TIMEOUTS.officeReady });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => !!window.escritorio, null, { timeout: TIMEOUTS.officeReady });
    await page.locator('[data-testid="hosts-bar"]').waitFor({ state: 'attached', timeout: TIMEOUTS.officeReady });
    return { app, page };
  } catch (error) {
    await killApp(app);
    throw error;
  }
}

/** As janelas do app estão todas escondidas? */
export async function windowsHidden(app) {
  const visible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));
  return { count: visible.length, hidden: visible.every((v) => v === false) };
}

function exited(proc) {
  return proc.exitCode !== null || proc.signalCode !== null;
}

/**
 * Fecha pelo caminho normal: `app.quit()` (o `before-quit` do app desconecta os servidores e guarda o que foi visto).
 * Espera o processo sair; se não sair a tempo, encerra à força e avisa.
 */
export async function quitApp(app) {
  const proc = app.process();
  const gone = new Promise((resolve) => {
    if (exited(proc)) resolve();
    else proc.once('exit', () => resolve());
  });
  const closing = app.close().catch(() => {});
  const timer = new Promise((resolve) => setTimeout(() => resolve('timeout'), TIMEOUTS.quit));
  const result = await Promise.race([gone.then(() => 'ok'), timer]);
  if (result === 'ok') {
    await closing;
    return { graceful: true, exitCode: proc.exitCode };
  }
  await killApp(app);
  return { graceful: false, exitCode: proc.exitCode };
}

/**
 * Último recurso: encerra a árvore do app. No Windows o Playwright abre o app por um `cmd.exe` (`app.process()`); o
 * `taskkill /T` leva junto o Electron e os ssh.exe dele (só os filhos deste processo).
 */
export async function killApp(app) {
  const proc = app.process();
  if (exited(proc)) return;
  await new Promise((resolve) => {
    execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => resolve());
  });
  await new Promise((resolve) => {
    if (exited(proc)) resolve();
    else {
      proc.once('exit', () => resolve());
      setTimeout(resolve, 10_000);
    }
  });
}
