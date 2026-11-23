// Task 3: first SDK conversation on the server — login reuse, CLAUDE.md, models, message shapes.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { logEvent } from './lib/log.mjs';
import { SPIKE_OPTIONS, TEST_DIR } from './lib/options.mjs';

async function run(label, extraOptions, { inspect = false } = {}) {
  const q = query({
    prompt: 'Diga oi em uma frase.',
    options: {
      ...SPIKE_OPTIONS,
      cwd: TEST_DIR,
      model: 'haiku',
      permissionMode: 'default',
      includePartialMessages: true,
      ...extraOptions,
    },
  });

  let deltas = 0;
  let text = '';
  let sawStreamShape = false;
  let sawAssistantShape = false;

  for await (const msg of q) {
    if (msg.type === 'system' && msg.subtype === 'init') {
      logEvent(`${label} init`, {
        model: msg.model,
        permissionMode: msg.permissionMode,
        cwd: msg.cwd,
        tools: msg.tools.length,
        mcp_servers: msg.mcp_servers.map((s) => `${s.name}:${s.status}`),
        slash_commands: msg.slash_commands.length,
        apiKeySource: msg.apiKeySource,
        claude_code_version: msg.claude_code_version,
        output_style: msg.output_style,
        skills: msg.skills?.length,
        plugins: msg.plugins?.length,
        session_id: msg.session_id,
      });
      if (inspect) {
        try {
          const models = await q.supportedModels();
          logEvent(
            `${label} models`,
            models.map((m) => ({ value: m.value, displayName: m.displayName, supportsAutoMode: m.supportsAutoMode })),
          );
        } catch (err) {
          logEvent(`${label} models ERROR`, String(err));
        }
        try {
          const info = await q.accountInfo();
          logEvent(`${label} account`, {
            fields: Object.keys(info ?? {}),
            subscriptionType: info?.subscriptionType ?? null,
          });
        } catch (err) {
          logEvent(`${label} account ERROR`, String(err));
        }
      }
    } else if (msg.type === 'stream_event') {
      if (!sawStreamShape) {
        sawStreamShape = true;
        logEvent(`${label} stream_event shape`, { keys: Object.keys(msg), eventType: msg.event?.type });
      }
      if (msg.event?.type === 'content_block_delta' && msg.event.delta?.type === 'text_delta') deltas++;
    } else if (msg.type === 'assistant') {
      if (!sawAssistantShape) {
        sawAssistantShape = true;
        logEvent(`${label} assistant shape`, {
          keys: Object.keys(msg),
          messageKeys: Object.keys(msg.message),
          model: msg.message.model,
          blockTypes: msg.message.content.map((b) => b.type),
        });
      }
      for (const block of msg.message.content) if (block.type === 'text') text += block.text;
    } else if (msg.type === 'result') {
      logEvent(`${label} result`, {
        keys: Object.keys(msg),
        subtype: msg.subtype,
        duration_ms: msg.duration_ms,
        usage: msg.usage,
        total_cost_usd: msg.total_cost_usd,
      });
    } else {
      logEvent(`${label} other`, { type: msg.type, subtype: msg.subtype });
    }
  }

  logEvent(`${label} summary`, { deltas, text, endsWithBanana: /BANANA\W*$/i.test(text.trim()) });
}

await run('A', {}, { inspect: true });
await run('B', { settingSources: [] });
