import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentEvent, AssistantBlock } from '@escritorio-ia/protocol';

const TRUNCATED_SUFFIX = '… (truncado)';

export function toolResultText(content: unknown, maxChars = 20000): string {
  let text: string;
  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    text = content
      .map((b) => {
        const block = b as { type?: string; text?: unknown };
        if (block?.type === 'text' && typeof block.text === 'string') return block.text;
        if (block?.type === 'image') return '[imagem]';
        return '';
      })
      .filter((s) => s !== '')
      .join('\n');
  } else {
    text = '';
  }
  return text.length > maxChars ? text.slice(0, maxChars) + TRUNCATED_SUFFIX : text;
}

export function cleanUserText(text: string): string {
  return text
    .replace(/<ide_opened_file>[\s\S]*?opened the file (\S+)[\s\S]*?<\/ide_opened_file>/g, '[IDE: arquivo aberto $1]')
    .replace(/<(ide_[a-z_]+)>[\s\S]*?<\/\1>/g, '[contexto da IDE]');
}

// Os tipos do SDK são uniões estritas; as mensagens observadas são lidas de forma estrutural.
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function normalizeSdkMessage(msg: SDKMessage): AgentEvent[] {
  const m = msg as unknown as Loose;
  switch (m.type) {
    case 'system':
      return normalizeSystem(m);
    case 'stream_event': {
      const ev = m.event;
      if (m.parent_tool_use_id == null && ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta'
        && typeof ev.delta.text === 'string') {
        // Sem o id (ausente no sdk.d.ts), '' deixa o chat juntar o trecho à bolha em andamento.
        const messageId = typeof m.api_message_id === 'string' ? m.api_message_id : '';
        return [{ type: 'assistant_delta', messageId, text: ev.delta.text }];
      }
      return [];
    }
    case 'assistant': {
      if (m.parent_tool_use_id != null) return [];
      const message = m.message ?? {};
      const blocks: AssistantBlock[] = [];
      for (const b of Array.isArray(message.content) ? message.content : []) {
        if (b?.type === 'text' && typeof b.text === 'string') blocks.push({ type: 'text', text: b.text });
        else if (b?.type === 'thinking' && typeof b.thinking === 'string' && b.thinking !== '') blocks.push({ type: 'thinking', text: b.thinking });
        else if (b?.type === 'tool_use') blocks.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input });
      }
      const events: AgentEvent[] = [
        { type: 'assistant_message', messageId: message.id, model: message.model, blocks, source: 'live' },
      ];
      const u = message.usage;
      if (u) {
        const usedTokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
          + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0);
        events.push({ type: 'context', usedTokens });
      }
      return events;
    }
    case 'user': {
      const content = m.message?.content;
      if (!Array.isArray(content)) return [];
      return content
        .filter((b: Loose) => b?.type === 'tool_result')
        .map((b: Loose): AgentEvent => ({
          type: 'tool_result', toolUseId: b.tool_use_id, isError: b.is_error === true, content: toolResultText(b.content),
        }));
    }
    case 'result':
      return [{
        type: 'turn_end', subtype: m.subtype, isError: m.is_error === true, durationMs: m.duration_ms,
        costUsd: m.total_cost_usd ?? null, resultText: typeof m.result === 'string' ? m.result : null,
      }];
    default:
      return [];
  }
}

function normalizeSystem(m: Loose): AgentEvent[] {
  switch (m.subtype) {
    case 'init':
      return [{ type: 'session', sessionId: m.session_id }];
    case 'session_state_changed':
      return m.state === 'running' ? [{ type: 'state', state: 'working' }] : [];
    case 'api_retry':
      return [{ type: 'notice', level: 'warn', code: 'api_retry', message: 'A API pediu uma nova tentativa; continuando…' }];
    case 'compact_boundary':
      return [{ type: 'notice', level: 'info', code: 'compacted', message: 'A conversa foi resumida para liberar contexto.' }];
    default:
      return [];
  }
}
