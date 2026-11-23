import { randomUUID } from 'node:crypto';
import type { AgentEvent, Decision, PendingRequest, PermissionModeId, RequestKind } from '@escritorio-ia/protocol';

export type PermissionResultLike =
  | { behavior: 'allow'; updatedInput: Record<string, unknown>; updatedPermissions?: unknown[] }
  | { behavior: 'deny'; message: string };

export interface AskOptions {
  signal: AbortSignal; suggestions?: Array<Record<string, unknown>>;
  displayName?: string; description?: string; toolUseID?: string; requestId?: string;
}

type Outcome = 'allowed' | 'denied' | 'answered' | 'cancelled';
type RespondResult =
  | { ok: true; followUpMode: PermissionModeId | null }
  | { ok: false; error: 'not_found' | 'invalid_decision' };

interface Entry {
  request: PendingRequest;
  suggestions: Array<Record<string, unknown>>;
  settle: (result: PermissionResultLike, outcome: Outcome) => void;
}

const CANCELLED: PermissionResultLike = { behavior: 'deny', message: 'Cancelado' };

function kindOf(toolName: string): RequestKind {
  if (toolName === 'AskUserQuestion') return 'question';
  if (toolName === 'ExitPlanMode') return 'plan';
  return 'permission';
}

export class RequestBroker {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly emit: (event: AgentEvent) => void) {}

  ask(toolName: string, input: Record<string, unknown>, options: AskOptions): Promise<PermissionResultLike> {
    const requestId = options.requestId ?? randomUUID();
    const suggestions = options.suggestions ?? [];
    const request: PendingRequest = {
      requestId, kind: kindOf(toolName), toolName, toolUseId: options.toolUseID ?? null,
      displayName: options.displayName ?? null, description: options.description ?? null,
      input, canPersist: suggestions.length > 0,
    };
    return new Promise<PermissionResultLike>((resolve) => {
      const { signal } = options;
      const onAbort = (): void => {
        // Chamado pelo AbortSignal (ex.: a query sendo fechada): um erro que escapasse daqui viraria
        // uncaughtException e derrubaria o serviço. O pedido já está resolvido; só o registro falhou.
        try {
          entry.settle(CANCELLED, 'cancelled');
        } catch (error) {
          console.error(`[pedidos] falha ao registrar o cancelamento do pedido ${requestId}:`, error);
        }
      };
      const entry: Entry = {
        request, suggestions,
        settle: (result, outcome) => {
          if (!this.entries.delete(requestId)) return;
          signal.removeEventListener('abort', onAbort);
          resolve(result);
          this.emit({ type: 'request_resolved', requestId, outcome });
        },
      };
      this.entries.set(requestId, entry);
      this.emit({ type: 'request', request });
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  respond(requestId: string, decision: Decision): RespondResult {
    const entry = this.entries.get(requestId);
    if (!entry) return { ok: false, error: 'not_found' };
    const { request, suggestions } = entry;
    const input = request.input;
    switch (decision.kind) {
      case 'allow': {
        if (request.kind !== 'permission') return { ok: false, error: 'invalid_decision' };
        const allow: PermissionResultLike = { behavior: 'allow', updatedInput: input };
        if (decision.scope === 'session' && suggestions.length > 0) {
          allow.updatedPermissions = suggestions.map((s) => ({ ...s, destination: 'session' }));
        } else if (decision.scope === 'project' && suggestions.length > 0) {
          allow.updatedPermissions = suggestions;
        }
        entry.settle(allow, 'allowed');
        return { ok: true, followUpMode: null };
      }
      case 'deny':
        entry.settle({ behavior: 'deny', message: decision.message }, 'denied');
        return { ok: true, followUpMode: null };
      case 'answer':
        if (request.kind !== 'question') return { ok: false, error: 'invalid_decision' };
        entry.settle({ behavior: 'allow', updatedInput: { ...input, answers: decision.answers } }, 'answered');
        return { ok: true, followUpMode: null };
      case 'approve_plan':
        if (request.kind !== 'plan') return { ok: false, error: 'invalid_decision' };
        // O modo seguinte vai junto da aprovação: o CLI o aplica ao sair do plano, sem corrida com outra chamada.
        entry.settle({
          behavior: 'allow', updatedInput: input,
          updatedPermissions: [{ type: 'setMode', mode: decision.mode, destination: 'session' }],
        }, 'allowed');
        return { ok: true, followUpMode: decision.mode };
      case 'reject_plan':
        if (request.kind !== 'plan') return { ok: false, error: 'invalid_decision' };
        entry.settle({ behavior: 'deny', message: decision.message }, 'denied');
        return { ok: true, followUpMode: null };
    }
  }

  pending(): PendingRequest[] {
    return [...this.entries.values()].map((e) => e.request);
  }

  cancelAll(): void {
    for (const entry of [...this.entries.values()]) entry.settle(CANCELLED, 'cancelled');
  }
}
