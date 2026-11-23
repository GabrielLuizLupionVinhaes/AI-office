import { randomBytes } from 'node:crypto';

import type { HookProvider } from '../../../vendor/pixel-agents/core/src/provider.js';
import { AgentRuntime } from '../../../vendor/pixel-agents/server/src/agentRuntime.js';
import { AgentStateStore } from '../../../vendor/pixel-agents/server/src/agentStateStore.js';
import { buildAssetCache } from '../../../vendor/pixel-agents/server/src/assetReload.js';
import { FileStateAdapter } from '../../../vendor/pixel-agents/server/src/fileStateAdapter.js';
import { createHttpServer } from '../../../vendor/pixel-agents/server/src/httpServer.js';
import { PtySessionManager } from '../../../vendor/pixel-agents/server/src/terminal/ptySessionManager.js';
import type { RemoteLauncher } from '../../../vendor/pixel-agents/server/src/types.js';
import type { AppPaths } from './paths.js';

export interface OfficeServer {
  /** `http://127.0.0.1:<porta>/?token=<token>`: o que a janela carrega. */
  url: string;
  port: number;
  token: string;
  /** O store dos agentes do escritório (a RemoteBridge o alimenta). */
  store: AgentStateStore;
  close(): Promise<void>;
}

/**
 * Provider nulo do AgentRuntime: os agentes do escritório são remotos (a RemoteBridge muda o store direto), então
 * não há hooks, transcrições nem comando de lançamento locais. O id é o `providerId` dos agentes remotos.
 */
const REMOTE_PROVIDER: HookProvider = {
  kind: 'hook',
  id: 'remote',
  displayName: 'Escritório de IAs',
  protocolVersion: 1,
  normalizeHookEvent: () => null,
  installHooks: async () => {},
  uninstallHooks: async () => {},
  areHooksInstalled: async () => false,
  consentDisclosure: () => ({ headline: '', disclosure: '' }),
  formatToolStatus: (toolName) => toolName,
  permissionExemptTools: new Set<string>(),
  subagentToolNames: new Set<string>(),
  readingTools: new Set<string>(),
};

const NO_LOCAL_TERMINAL = 'Sem terminal local no escritório.';

/**
 * Sobe o servidor do Pixel Agents dentro do processo do app, sem o `main()` da CLI: nada de registro de servidores,
 * varreduras do `~/.claude/projects` ou instalação de hooks. Escuta só em 127.0.0.1, numa porta livre, com um token
 * novo (32 bytes aleatórios em hex) a cada execução.
 */
export async function startOfficeServer(opts: {
  paths: AppPaths;
  staticDir: string;
  distRoot: string;
  remote: RemoteLauncher;
}): Promise<OfficeServer> {
  // 1. A pasta de dados do escritório, antes de qualquer leitura ou escrita do vendor (pixelAgentsDir()).
  process.env.PIXEL_AGENTS_HOME = opts.paths.officeHome;

  // 2. Assets, store com persistência em arquivo e o runtime (só para o que o vendor espera dele: nada roda sozinho).
  const assetCache = await buildAssetCache(opts.distRoot, []);
  const store = new AgentStateStore();
  store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
  const runtime = new AgentRuntime(store, REMOTE_PROVIDER);

  // 3. O servidor HTTP + WebSocket; os agentes são lançados e fechados pelo `remote`.
  const token = randomBytes(32).toString('hex');
  const { app, port } = await createHttpServer({
    embedded: false,
    host: '127.0.0.1',
    port: 0,
    token,
    store,
    runtime,
    staticDir: opts.staticDir,
    assetCache,
    ptyManager: PtySessionManager.disabled(NO_LOCAL_TERMINAL),
    remote: opts.remote,
  });

  // 4. A URL que a janela abre.
  return {
    url: `http://127.0.0.1:${port}/?token=${token}`,
    port,
    token,
    store,
    async close() {
      // Para timers e observadores sem tirar os agentes do store (e sem regravar a lista salva).
      runtime.stop();
      await app.close();
    },
  };
}
