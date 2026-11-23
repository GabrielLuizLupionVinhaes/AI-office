import { PROTOCOL_VERSION, type HostInfo, type PermissionModeId } from '@escritorio-ia/protocol';
import { createInputQueue } from './inputQueue.js';
import { SDK_PRESET, type SdkAdapter } from './sdk.js';

const CACHE_MS = 600_000;
// Fase 1: bypassPermissions nunca é oferecido, em nenhum host.
const PERMISSION_MODES: PermissionModeId[] = ['default', 'acceptEdits', 'plan', 'auto'];

export interface HostInfoDeps {
  sdk: SdkAdapter; homeDir: string; isRoot: boolean; user: string; hostname: string;
  serviceVersion: string; sdkVersion: string; claudeCodeVersion: () => string | null; now?: () => number;
}

export function createHostInfo(deps: HostInfoDeps): () => Promise<HostInfo> {
  const now = deps.now ?? Date.now;
  let cached: { at: number; value: HostInfo } | null = null;
  let inflight: Promise<HostInfo> | null = null;

  async function probe(): Promise<HostInfo> {
    // Sonda: query com entrada vazia (nenhuma mensagem enviada), então não gasta tokens.
    const input = createInputQueue();
    const q = deps.sdk.query({ prompt: input.iterable, options: { ...SDK_PRESET, cwd: deps.homeDir } });
    try {
      await q.initializationResult();
      const models = await q.supportedModels();
      const account = await q.accountInfo();
      return {
        hostname: deps.hostname, user: deps.user, isRoot: deps.isRoot, serviceVersion: deps.serviceVersion,
        protocolVersion: PROTOCOL_VERSION, sdkVersion: deps.sdkVersion, claudeCodeVersion: deps.claudeCodeVersion(),
        subscriptionType: account.subscriptionType ?? null,
        models: models.map((m) => ({ value: m.value, displayName: m.displayName, supportsAutoMode: m.supportsAutoMode === true })),
        permissionModes: [...PERMISSION_MODES],
      };
    } finally {
      input.end();
      q.close();
    }
  }

  return async () => {
    if (cached && now() - cached.at <= CACHE_MS) return cached.value;
    inflight ??= probe()
      .then((value) => {
        cached = { at: now(), value };
        return value;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };
}
