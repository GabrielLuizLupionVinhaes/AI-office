export const PROTOCOL_VERSION = 1;
export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'] as const;
export type PermissionModeId = (typeof PERMISSION_MODES)[number];
/** Os níveis de esforço do Claude Code (`/effort`), do menor ao maior. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];
/** O nome de uma conversa (agente): de 1 a 60 caracteres, sem espaços nas pontas nem caracteres de controle. */
export const AGENT_NAME_MAX = 60;
export type AgentState = 'idle' | 'working' | 'waiting' | 'sleeping' | 'error' | 'closed';
export type RequestKind = 'permission' | 'question' | 'plan';

export interface PendingRequest {
  requestId: string; kind: RequestKind; toolName: string; toolUseId: string | null;
  displayName: string | null; description: string | null; input: Record<string, unknown>; canPersist: boolean;
}
export type AssistantBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown };
export type NoticeCode = 'api_retry' | 'interrupted' | 'compacted' | 'history_imported' | 'process_error' | 'service_restarted';
export type AgentEvent =
  | { type: 'state'; state: AgentState }
  | { type: 'session'; sessionId: string }
  | { type: 'user_message'; text: string; source: 'app' | 'history' }
  | { type: 'assistant_delta'; messageId: string; text: string }
  | { type: 'assistant_message'; messageId: string; model: string; blocks: AssistantBlock[]; source: 'live' | 'history' }
  | { type: 'tool_result'; toolUseId: string; isError: boolean; content: string }
  | { type: 'request'; request: PendingRequest }
  | { type: 'request_resolved'; requestId: string; outcome: 'allowed' | 'denied' | 'answered' | 'cancelled' }
  | { type: 'turn_end'; subtype: string; isError: boolean; durationMs: number; costUsd: number | null; resultText: string | null }
  | { type: 'context'; usedTokens: number }
  /** `effort` null: o padrão do modelo. Ausente nos eventos de serviços 0.1.0 (sem esforço). */
  | { type: 'settings'; model: string; permissionMode: PermissionModeId; effort?: EffortLevel | null }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; code: NoticeCode; message: string };
export interface EventEnvelope { agentId: string; seq: number; at: number; event: AgentEvent }

export interface AgentSummary {
  agentId: string; name: string; cwd: string; sessionId: string | null; model: string; permissionMode: PermissionModeId;
  /** O esforço escolhido (null: o padrão do modelo). Ausente em serviços 0.1.0. */
  effort?: EffortLevel | null;
  state: AgentState; pending: PendingRequest[]; createdAt: string; lastActivityAt: string; lastSeq: number;
}
export type Decision =
  | { kind: 'allow'; scope: 'once' | 'session' | 'project' }
  | { kind: 'deny'; message: string }
  | { kind: 'answer'; answers: Record<string, string> }
  | { kind: 'approve_plan'; mode: 'default' | 'acceptEdits' }
  | { kind: 'reject_plan'; message: string };

export interface ModelOption {
  value: string; displayName: string; supportsAutoMode: boolean;
  /** Os níveis de esforço que o modelo aceita (vazio: sem esforço). Ausente em serviços 0.1.0. */
  effortLevels?: EffortLevel[];
}
export interface HostInfo {
  hostname: string; user: string; isRoot: boolean; serviceVersion: string; protocolVersion: number;
  sdkVersion: string; claudeCodeVersion: string | null; subscriptionType: string | null;
  models: ModelOption[]; permissionModes: PermissionModeId[];
}
export interface DirListing { path: string; parent: string | null; dirs: { name: string; path: string }[] }
export interface SessionSummary { sessionId: string; title: string; lastModified: number; fileSize: number | null; gitBranch: string | null }

export type ClientRequest =
  | { type: 'host.info' }
  | { type: 'fs.listDirs'; path: string }
  | { type: 'sessions.list'; dir: string; offset: number; limit: number }
  | { type: 'agent.list' }
  | {
    type: 'agent.create'; name: string; cwd: string; model: string; permissionMode: PermissionModeId;
    effort?: EffortLevel | null; resume?: { sessionId: string; fork: boolean };
  }
  | { type: 'agent.send'; agentId: string; text: string }
  | { type: 'agent.interrupt'; agentId: string }
  | { type: 'agent.setModel'; agentId: string; model: string }
  | { type: 'agent.setMode'; agentId: string; mode: PermissionModeId }
  /** null volta ao padrão do modelo. */
  | { type: 'agent.setEffort'; agentId: string; effort: EffortLevel | null }
  | { type: 'agent.rename'; agentId: string; name: string }
  | { type: 'agent.respond'; agentId: string; requestId: string; decision: Decision }
  | { type: 'agent.history'; agentId: string; beforeSeq: number | null; limit: number }
  | { type: 'agent.close'; agentId: string };
export type ErrorCode = 'unauthorized' | 'protocol_mismatch' | 'bad_request' | 'not_found' | 'invalid_state' | 'internal';
export type ClientMessage =
  | { type: 'hello'; token: string; protocolVersion: number; cursors: Record<string, number> }
  | { type: 'request'; id: string; request: ClientRequest };
export type ServiceMessage =
  | { type: 'welcome'; protocolVersion: number; serviceVersion: string; agents: AgentSummary[] }
  | { type: 'response'; id: string; ok: true; result: unknown }
  | { type: 'response'; id: string; ok: false; error: { code: ErrorCode; message: string } }
  | { type: 'event'; envelope: EventEnvelope }
  | { type: 'agent_updated'; agent: AgentSummary }
  | { type: 'error'; code: ErrorCode; message: string };

export interface RequestResultMap {
  'host.info': HostInfo;
  'fs.listDirs': DirListing;
  'sessions.list': { sessions: SessionSummary[]; hasMore: boolean };
  'agent.list': AgentSummary[];
  'agent.create': AgentSummary;
  'agent.send': Record<string, never>;
  'agent.interrupt': Record<string, never>;
  'agent.setModel': Record<string, never>;
  'agent.setMode': Record<string, never>;
  'agent.setEffort': Record<string, never>;
  'agent.rename': Record<string, never>;
  'agent.respond': Record<string, never>;
  'agent.history': { events: EventEnvelope[]; hasMore: boolean };
  'agent.close': Record<string, never>;
}
export type RequestResult<T extends ClientRequest['type']> = RequestResultMap[T];
