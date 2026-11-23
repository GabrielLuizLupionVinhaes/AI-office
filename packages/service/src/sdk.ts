import {
  getSessionMessages, listSessions, query,
  type GetSessionMessagesOptions, type ListSessionsOptions, type Options, type Query, type SDKSessionInfo,
  type SDKUserMessage, type SessionMessage,
} from '@anthropic-ai/claude-agent-sdk';

/** O que o serviço usa do SDK; nos testes entra o FakeSdk. */
export interface SdkAdapter {
  query(params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query;
  listSessions(options: ListSessionsOptions): Promise<SDKSessionInfo[]>;
  getSessionMessages(sessionId: string, options: GetSessionMessagesOptions): Promise<SessionMessage[]>;
}

export const realSdk: SdkAdapter = { query, listSessions, getSessionMessages };

/** Como o Claude Code do VS Code: prompt do Claude Code e CLAUDE.md/configurações de todas as fontes. */
export const SDK_PRESET: Pick<Options, 'systemPrompt' | 'settingSources'> = {
  systemPrompt: { type: 'preset', preset: 'claude_code' },
  settingSources: ['user', 'project', 'local'],
};
