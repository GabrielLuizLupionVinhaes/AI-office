import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { EFFORT_LEVELS, PROTOCOL_VERSION, type EffortLevel, type HostInfo, type PermissionModeId } from '@escritorio-ia/protocol';
import { ServiceError } from './errors.js';
import { createInputQueue } from './inputQueue.js';
import { SDK_PRESET, type SdkAdapter } from './sdk.js';

const CACHE_MS = 600_000;
const PROBE_TIMEOUT_MS = 30_000;
// Fase 1: bypassPermissions nunca é oferecido, em nenhum host.
const PERMISSION_MODES: PermissionModeId[] = ['default', 'acceptEdits', 'plan', 'auto'];

/** Os níveis de esforço do modelo que o protocolo conhece, na ordem do menor ao maior; nenhum sem esforço. */
function effortLevelsOf(model: { supportsEffort?: boolean; supportedEffortLevels?: readonly string[] }): EffortLevel[] {
  if (model.supportsEffort !== true) return [];
  const offered = new Set(model.supportedEffortLevels ?? []);
  return EFFORT_LEVELS.filter((level) => offered.has(level));
}

export interface HostInfoDeps {
  sdk: SdkAdapter; homeDir: string; isRoot: boolean; user: string; hostname: string;
  serviceVersion: string; sdkVersion: string; claudeCodeVersion: () => string | null; now?: () => number;
  /** Quanto esperar a sonda responder (padrão 30 000 ms). */
  probeTimeoutMs?: number;
}

export function createHostInfo(deps: HostInfoDeps): () => Promise<HostInfo> {
  const now = deps.now ?? Date.now;
  const probeTimeoutMs = deps.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
  let cached: { at: number; value: HostInfo } | null = null;
  let inflight: Promise<HostInfo> | null = null;

  async function ask(q: Query): Promise<HostInfo> {
    await q.initializationResult();
    const models = await q.supportedModels();
    const account = await q.accountInfo();
    return {
      hostname: deps.hostname, user: deps.user, isRoot: deps.isRoot, serviceVersion: deps.serviceVersion,
      protocolVersion: PROTOCOL_VERSION, sdkVersion: deps.sdkVersion, claudeCodeVersion: deps.claudeCodeVersion(),
      subscriptionType: account.subscriptionType ?? null,
      models: models.map((m) => ({
        value: m.value, displayName: m.displayName, supportsAutoMode: m.supportsAutoMode === true,
        effortLevels: effortLevelsOf(m),
      })),
      permissionModes: [...PERMISSION_MODES],
    };
  }

  async function probe(): Promise<HostInfo> {
    // Sonda: query com entrada vazia (nenhuma mensagem enviada), então não gasta tokens.
    const input = createInputQueue();
    const q = deps.sdk.query({ prompt: input.iterable, options: { ...SDK_PRESET, cwd: deps.homeDir } });
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Um CLI que nunca responde não pode segurar o host.info para sempre (nem a sonda viva).
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new ServiceError('internal', 'Tempo esgotado ao consultar o Claude Code no servidor.')),
        probeTimeoutMs,
      );
    });
    try {
      return await Promise.race([ask(q), timeout]);
    } finally {
      clearTimeout(timer);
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
