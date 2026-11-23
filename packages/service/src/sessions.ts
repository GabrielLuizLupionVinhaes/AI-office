import type { AgentEvent, AssistantBlock, SessionSummary } from '@escritorio-ia/protocol';
import { cleanUserText, toolResultText } from './normalize.js';
import type { SdkAdapter } from './sdk.js';

export async function listOldSessions(sdk: SdkAdapter, dir: string, offset: number, limit: number):
  Promise<{ sessions: SessionSummary[]; hasMore: boolean }> {
  // includeWorktrees:false: sem isso o SDK devolve também conversas de outras worktrees do repositório.
  const infos = await sdk.listSessions({ dir, offset, limit, includeWorktrees: false });
  const sessions = infos.map((s): SessionSummary => ({
    sessionId: s.sessionId,
    title: s.customTitle ?? s.summary ?? s.firstPrompt ?? '(sem título)',
    lastModified: s.lastModified,
    fileSize: s.fileSize ?? null,
    gitBranch: s.gitBranch ?? null,
  }));
  return { sessions, hasMore: infos.length === limit };
}

// Mensagens do SDK são lidas de forma estrutural (o conteúdo vem da API, como string ou blocos).
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function importHistory(sdk: SdkAdapter, sessionId: string, dir: string, maxMessages: number):
  Promise<AgentEvent[]> {
  const all = await sdk.getSessionMessages(sessionId, { dir });
  const kept = all.slice(-maxMessages);
  const events: AgentEvent[] = [];
  for (const item of kept) {
    const message = ((item as unknown as Loose).message ?? {}) as Loose;
    if (item.type === 'user') {
      const blocks: Loose[] = Array.isArray(message.content) ? message.content : [];
      const text = typeof message.content === 'string'
        ? message.content
        : blocks.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('');
      if (text !== '') events.push({ type: 'user_message', text: cleanUserText(text), source: 'history' });
      for (const b of blocks) {
        if (b?.type === 'tool_result') {
          events.push({
            type: 'tool_result', toolUseId: b.tool_use_id, isError: b.is_error === true, content: toolResultText(b.content),
          });
        }
      }
    } else if (item.type === 'assistant') {
      const blocks: AssistantBlock[] = [];
      for (const b of Array.isArray(message.content) ? (message.content as Loose[]) : []) {
        if (b?.type === 'text' && typeof b.text === 'string') blocks.push({ type: 'text', text: b.text });
        else if (b?.type === 'thinking' && typeof b.thinking === 'string' && b.thinking !== '') blocks.push({ type: 'thinking', text: b.thinking });
        else if (b?.type === 'tool_use') blocks.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input });
      }
      events.push({
        type: 'assistant_message', messageId: String(message.id ?? item.uuid), model: String(message.model ?? ''),
        blocks, source: 'history',
      });
    }
  }
  events.push({
    type: 'notice', level: 'info', code: 'history_imported', message: `${kept.length} mensagens anteriores importadas.`,
  });
  return events;
}
