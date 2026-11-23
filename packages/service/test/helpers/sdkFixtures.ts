import type { SDKMessage, SDKResultError } from '@anthropic-ai/claude-agent-sdk';

// Builders de mensagens no formato observado do SDK 0.3.330 (spikes/fase0/FINDINGS.md).
const asMsg = (m: unknown): SDKMessage => m as unknown as SDKMessage;

export function sdkInit(sessionId: string): SDKMessage {
  return asMsg({ type: 'system', subtype: 'init', session_id: sessionId, uuid: `init-${sessionId}`, apiKeySource: 'none', model: 'claude-haiku-5-5' });
}

export function sdkStateChanged(state: 'running' | 'idle' | 'requires_action'): SDKMessage {
  return asMsg({ type: 'system', subtype: 'session_state_changed', state, session_id: 's1', uuid: `state-${state}` });
}

export function sdkTextDelta(apiMessageId: string, text: string, parentToolUseId: string | null = null): SDKMessage {
  return asMsg({
    type: 'stream_event',
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    session_id: 's1', parent_tool_use_id: parentToolUseId, uuid: 'delta-uuid', api_message_id: apiMessageId,
  });
}

export function sdkAssistant(id: string, model: string, content: unknown[], usage?: object): SDKMessage {
  return asMsg({
    type: 'assistant',
    message: { id, model, role: 'assistant', content, ...(usage ? { usage } : {}) },
    parent_tool_use_id: null, session_id: 's1', uuid: `assistant-${id}`, timestamp: '2026-11-22T12:00:00.000Z',
  });
}

export function sdkToolResult(toolUseId: string, content: unknown, isError = false): SDKMessage {
  return asMsg({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content, is_error: isError }] },
    parent_tool_use_id: null, session_id: 's1', uuid: `result-${toolUseId}`,
  });
}

export function sdkResult(subtype: 'success' | SDKResultError['subtype'], result?: string): SDKMessage {
  const isError = subtype !== 'success';
  return asMsg({
    type: 'result', subtype, is_error: isError, duration_ms: 1200, total_cost_usd: 0.01, num_turns: 1,
    session_id: 's1', uuid: `result-${subtype}`, ...(isError ? {} : { result: result ?? '' }),
  });
}

export function sdkApiRetry(): SDKMessage {
  return asMsg({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 3, retry_delay_ms: 1000, session_id: 's1', uuid: 'retry-uuid' });
}
