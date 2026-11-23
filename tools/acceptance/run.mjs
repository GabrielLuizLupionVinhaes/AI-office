// Roteiro automático do aceite da Fase 1 (Plano 4, Task 8): dirige o app empacotado, com a janela escondida, pelo
// Playwright (Electron). Ver tools/acceptance/README.md.
//
//   node tools/acceptance/run.mjs --dry            plano e configuração; não abre nada, não lê a senha
//   node tools/acceptance/run.mjs --attach-check   abre o app escondido numa pasta temporária, acha a barra de
//                                                  servidores e fecha; sem senha, sem conectar
//   node tools/acceptance/run.mjs                  o aceite completo (precisa de ESCRITORIO_SSH_PW)
//
// O console só recebe as linhas dos passos (`PASSO <n> OK|FALHOU <motivo>`), contagens, as linhas do registro de
// aceite (NOTIFY/AWAY) e os comandos que o controlador roda no servidor. Nunca a senha nem o token do escritório.
import * as fs from 'node:fs';
import * as path from 'node:path';

// O log de depuração do Playwright mostraria os argumentos das ações: desligado antes de carregá-lo.
if (/pw:|\*/.test(process.env.DEBUG ?? '')) delete process.env.DEBUG;
delete process.env.PWDEBUG;

const { prepareRun, removeTemp, launchApp, quitApp, windowsHidden } = await import('./lib/app.mjs');
const { helperEnv, readConfig, REMOTE, REPO_ROOT } = await import('./lib/config.mjs');
const { planLines } = await import('./lib/plan.mjs');
const { pumpLog, SCENARIO, step9 } = await import('./lib/steps.mjs');
const { errorLine, redact } = await import('./lib/text.mjs');
const { containsPath, isAppTunnel, listSshProcesses } = await import('./lib/tunnel.mjs');
const ui = await import('./lib/ui.mjs');

/** O que nunca pode aparecer no console (a senha, depois de lida). */
const secrets = [];

/** A senha: lida uma vez e tirada do ambiente (nenhum processo aberto pelo roteiro a herda). */
function takePassword() {
  const value = process.env.ESCRITORIO_SSH_PW;
  delete process.env.ESCRITORIO_SSH_PW;
  if (typeof value !== 'string' || value === '') return null;
  secrets.push(value);
  return value;
}

// Uma rejeição perdida (ex.: do Playwright com o app já fechado) vira uma linha filtrada, nunca o erro cru.
process.on('unhandledRejection', (reason) => {
  process.stdout.write(`${redact(`ERRO não tratado: ${errorLine(reason)}`, secrets)}
`);
});

function makeOut(secrets) {
  const print = (line) => process.stdout.write(`${redact(line, secrets)}\n`);
  return {
    raw: print,
    step: (n, ok, reason) => print(ok ? `PASSO ${n} OK` : `PASSO ${n} FALHOU ${reason}`),
    info: (n, text) => print(`PASSO ${n} · ${text}`),
    cmd: (what, command) => print(`COMANDO ${what}: ${command}`),
  };
}

function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

function playwrightVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'node_modules', 'playwright-core', 'package.json'), 'utf-8'));
    return pkg.version;
  } catch {
    return null;
  }
}

// ── --dry ─────────────────────────────────────────────────────────────

function dry(cfg) {
  const out = makeOut([]);
  const pw = playwrightVersion();
  out.raw('ROTEIRO DO ACEITE DA FASE 1 (--dry: nada é aberto, a senha não é lida)');
  out.raw(`executável: ${cfg.exe} (${exists(cfg.exe) ? 'existe' : 'AUSENTE: npm run dist -w @escritorio-ia/app'})`);
  out.raw(`playwright-core: ${pw ?? 'AUSENTE: npm install'}`);
  out.raw(`servidor: ${cfg.hostAlias}`);
  out.raw(`pasta temporária: ${path.join(cfg.tempParent, 'escritorio-aceite-XXXXXX')} (APPDATA e LOCALAPPDATA do app)`);
  out.raw(`known_hosts de origem: ${cfg.knownHostsSource} (${exists(cfg.knownHostsSource) ? 'existe' : 'AUSENTE'})`);
  out.raw(`hosts.json semeado: { "${cfg.hostAlias}": { "needsPassword": true } } (nenhuma tentativa só com a chave)`);
  out.raw(`espera do passo 6: ${Math.round(cfg.awayWaitMs / 1000)} s`);
  out.raw(`portão do passo 7: ${cfg.step7Gate ?? 'nenhum (a referência no servidor é criada antes da execução)'}`);
  out.raw('senha: ESCRITORIO_SSH_PW, lida só na execução completa, digitada no diálogo e nunca impressa; Lembrar desmarcado');
  if (cfg.only) out.raw(`passos escolhidos (--only): ${cfg.only.join(', ')}`);
  for (const line of planLines(cfg.only)) out.raw(line);
  out.raw(`COMANDO antes da execução (no servidor): ${REMOTE.createReference}`);
  out.raw(`COMANDO depois do passo 7 (no servidor): ${REMOTE.findNewer}`);
  out.raw(`COMANDO limpeza (no servidor): ${REMOTE.cleanup}`);
  const ready = exists(cfg.exe) && pw !== null && exists(cfg.knownHostsSource);
  out.raw(ready ? 'DRY OK' : 'DRY FALTANDO itens acima');
  return ready ? 0 : 1;
}

// ── --attach-check ────────────────────────────────────────────────────

async function attachCheck(cfg) {
  const out = makeOut([]);
  const say = (text) => out.raw(`ATTACH_CHECK ${text}`);
  if (!exists(cfg.exe)) {
    say(`FALHOU executável ausente: ${cfg.exe}`);
    return 1;
  }
  const paths = prepareRun(cfg, { seedKnownHosts: exists(cfg.knownHostsSource) });
  const problems = [];
  let app = null;
  try {
    const t0 = Date.now();
    const launched = await launchApp(cfg, paths);
    app = launched.app;
    const { page } = launched;
    say(`app aberto e escritório pronto em ${Math.round((Date.now() - t0) / 1000)} s`);
    const win = await windowsHidden(app);
    say(`janelas: ${win.count}, escondidas: ${win.hidden ? 'sim' : 'NÃO'}`);
    if (!win.hidden || win.count === 0) problems.push('janela visível ou ausente');
    const probe = await page.evaluate(() => new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ raf: false }), 3000);
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve({ raf: true });
      });
    }).then((r2) => ({
      ...r2,
      visibility: document.visibilityState,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      width: window.innerWidth,
      api: !!window.escritorio,
    })));
    say(`página: escritorio=${probe.api}, visibilidade=${probe.visibility}, quadros=${probe.raf ? 'sim' : 'não'}, reduzir movimento=${probe.reducedMotion}, largura=${probe.width}`);
    if (!probe.api) problems.push('window.escritorio ausente');
    const bar = await page.locator(ui.T('hosts-bar')).count();
    const chips = await page.locator(ui.T('host-chip')).count();
    say(`barra de servidores: ${bar === 1 ? 'encontrada' : 'AUSENTE'} (chips: ${chips})`);
    if (bar !== 1) problems.push('barra de servidores ausente');

    const rooms = await ui.openRoomsPanel(page);
    say(`painel Salas abriu (salas: ${rooms.length})`);
    await ui.closeTopModal(page);
    await ui.waitUntil(async () => (await page.locator(ui.T('rooms-panel')).count()) === 0, { timeout: 5000, what: 'painel Salas fechado' });

    await ui.openRoomModal(page);
    const modal = await ui.roomModalState(page);
    const listed = modal.hosts.includes(cfg.hostAlias);
    say(`modal Nova sala abriu pelo + (servidores: ${modal.hosts.length}; ${cfg.hostAlias}: ${listed ? 'listado' : 'NÃO listado'}; nenhum escolhido)`);
    if (!listed) problems.push(`${cfg.hostAlias} não está no ~/.ssh/config`);
    if (listed) {
      // Escolher o servidor no modal não conecta (só o botão Conectar ou a senha conectam): mostra o que o passo 1
      // vai ver com o hosts.json semeado. Nenhum botão de conexão é clicado.
      await ui.chooseOption(page.locator(ui.T('room-host')), cfg.hostAlias, 'servidor no modal');
      const step = await ui.waitUntil(async () => (await ui.roomModalState(page))?.step ?? null, { timeout: 5000, what: 'estado do servidor no modal' });
      say(`servidor escolhido no modal, sem conectar: ${step === 'password' ? '"Informar a senha"' : `estado "${step}"`}`);
      if (step !== 'password') problems.push(`o modal não pede a senha (estado "${step}")`);
    }
    await ui.press(page.locator(ui.T('room-cancel')), 'Cancelar');
    await ui.waitUntil(async () => (await ui.roomModalState(page)) === null, { timeout: 5000, what: 'modal fechado' });

    // O filtro do túnel contra os ssh.exe reais deste PC (só leitura): sem conexão, nenhum é do app.
    const ssh = await listSshProcesses(helperEnv(process.env));
    const ours = ssh.filter((p) => isAppTunnel(p, paths.knownHosts)).length;
    const usingTemp = ssh.filter((p) => containsPath(p.commandLine, paths.knownHosts)).length;
    say(`ssh.exe no Windows: ${ssh.length}; túnel do app: ${ours}; usando a pasta temporária: ${usingTemp}`);
    if (ours !== 0 || usingTemp !== 0) problems.push('um ssh.exe usa a pasta temporária sem conexão pedida');
    const quit = await quitApp(app);
    app = null;
    say(`app fechado pelo caminho normal: ${quit.graceful ? 'sim' : 'NÃO (encerrado à força)'}`);
    if (!quit.graceful) problems.push('o app não fechou sozinho');
    say(`registro de aceite: ${exists(paths.log) ? 'tem linhas (inesperado)' : 'vazio (nenhum aviso)'}`);
  } catch (error) {
    problems.push(errorLine(error));
  } finally {
    if (app) await quitApp(app).catch(() => {});
    const removed = await removeTemp(paths.root);
    say(`pasta temporária apagada: ${removed ? 'sim' : 'NÃO'}`);
  }
  say(problems.length === 0 ? 'OK' : `FALHOU ${problems.join('; ')}`);
  return problems.length === 0 ? 0 : 1;
}

// ── Aceite completo ───────────────────────────────────────────────────

async function fullRun(cfg) {
  const password = takePassword();
  const out = makeOut(secrets);
  if (!password) {
    out.raw('ESCRITORIO_SSH_PW ausente: nada foi aberto.');
    return 2;
  }
  if (!exists(cfg.exe)) {
    out.raw(`executável ausente: ${cfg.exe} (npm run dist -w @escritorio-ia/app); nada foi aberto.`);
    return 2;
  }
  if (!exists(cfg.knownHostsSource)) {
    out.raw(`known_hosts de origem ausente: ${cfg.knownHostsSource}; nada foi aberto.`);
    return 2;
  }
  const paths = prepareRun(cfg);
  const ctx = {
    cfg, paths, password, out,
    app: null, page: null, connected: false, step: 0,
    rooms: { teste: null, orbit: null },
    agents: { A: null, B: null, imported: null },
    created: new Set(),
    logPrinted: 0,
  };
  out.raw(`ACEITE servidor ${cfg.hostAlias}; pasta temporária ${paths.root}`);
  const pump = setInterval(() => pumpLog(ctx), 1000);
  const results = [];
  try {
    for (let i = 0; i < SCENARIO.length; i++) {
      const n = i + 1;
      if (cfg.only && !cfg.only.includes(n)) continue;
      ctx.step = n;
      try {
        await SCENARIO[i](ctx);
        results.push(true);
        out.step(n, true);
      } catch (error) {
        results.push(false);
        out.step(n, false, errorLine(error));
      }
    }
  } finally {
    ctx.step = 9;
    let problems = [];
    try {
      problems = await step9(ctx);
    } catch (error) {
      problems.push(errorLine(error));
    }
    out.cmd('limpeza no servidor', REMOTE.cleanup);
    clearInterval(pump);
    pumpLog(ctx);
    const removed = await removeTemp(paths.root);
    if (!removed) problems.push(`pasta temporária não apagada: ${paths.root}`);
    // A limpeza sempre roda (fecha agentes e o app); com --only sem o 9, ela só não conta como passo.
    if (!cfg.only || cfg.only.includes(9)) {
      results.push(problems.length === 0);
      out.step(9, problems.length === 0, problems.join('; '));
    } else if (problems.length > 0) {
      out.raw(`LIMPEZA (fora do --only) com problemas: ${problems.join('; ')}`);
    }
  }
  const ok = results.filter(Boolean).length;
  out.raw(`RESUMO ${ok}/${results.length} passos OK`);
  return ok === results.length ? 0 : 1;
}

// ── Entrada ───────────────────────────────────────────────────────────

const cfg = readConfig(process.env, process.argv.slice(2));
if (cfg.errors.length > 0) {
  for (const e of cfg.errors) process.stdout.write(`CONFIGURAÇÃO ${e}\n`);
  process.exit(2);
}
const code = cfg.mode === 'dry' ? dry(cfg) : cfg.mode === 'attach-check' ? await attachCheck(cfg) : await fullRun(cfg);
process.exit(code);
