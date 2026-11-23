// Final-review follow-up: plain resume (sleep/wake), session-scoped "allow", and listing of SDK-created sessions.
// Everything runs in TEST_DIR; the only command ever allowed is `touch spike-allow.txt` inside TEST_DIR.
// (`echo` is auto-allowed by Claude Code and never reaches canUseTool.)
import { existsSync } from 'node:fs';
import { posix } from 'node:path';
import { listSessions, query } from '@anthropic-ai/claude-agent-sdk';
import { createInputQueue } from './lib/inputQueue.mjs';
import { logEvent } from './lib/log.mjs';
import { SPIKE_OPTIONS, TEST_DIR } from './lib/options.mjs';

const deny = (message) => ({ behavior: 'deny', message });

// One persisted session; returns { sessionId, permissionMode, text } for a single prompt.
async function oneTurn(prompt, extraOptions = {}, decide = () => deny('Negado pelo spike')) {
  const input = createInputQueue();
  const q = query({
    prompt: input.iterable,
    options: {
      ...SPIKE_OPTIONS,
      cwd: TEST_DIR,
      model: 'haiku',
      canUseTool: async (toolName, toolInput, { signal: _s, ...rest }) => {
        const decision = await decide(toolName, toolInput, rest);
        logEvent('canUseTool', { toolName, input: toolInput, decision: decision.behavior });
        return decision;
      },
      ...extraOptions,
    },
  });
  input.push(prompt);
  let sessionId = null;
  let permissionMode = null;
  let text = '';
  for await (const msg of q) {
    if (msg.type === 'system' && msg.subtype === 'init') {
      sessionId = msg.session_id;
      permissionMode = msg.permissionMode;
    } else if (msg.type === 'assistant') {
      text += msg.message.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('');
    } else if (msg.type === 'result') {
      input.end();
    }
  }
  q.close();
  return { sessionId, permissionMode, text: text.trim() };
}

async function resumeScenario() {
  const first = await oneTurn('Guarde esta palavra-chave para depois: PITANGA. Responda só: ok.', {
    permissionMode: 'default',
  });
  logEvent('first', first);

  const withMode = await oneTurn('Qual era a palavra-chave que eu pedi para guardar? Responda só a palavra.', {
    resume: first.sessionId,
    permissionMode: 'acceptEdits',
  });
  logEvent('resume with permissionMode', {
    ...withMode,
    sameSessionId: withMode.sessionId === first.sessionId,
    remembers: /PITANGA/i.test(withMode.text),
  });

  const withoutMode = await oneTurn('Diga só: ok.', { resume: first.sessionId });
  logEvent('resume without permissionMode', withoutMode);
}

async function sessionAllowScenario() {
  const settingsFile = posix.join(TEST_DIR, '.claude', 'settings.local.json');
  const existedBefore = existsSync(settingsFile);
  let prompts = 0;
  const input = createInputQueue();
  const q = query({
    prompt: input.iterable,
    options: {
      ...SPIKE_OPTIONS,
      cwd: TEST_DIR,
      model: 'haiku',
      permissionMode: 'default',
      canUseTool: async (toolName, toolInput, { suggestions = [] }) => {
        prompts += 1;
        const cmd = String(toolInput.command).trim();
        // Only `touch spike-allow.txt`, optionally followed by `&& ls -l spike-allow.txt` (Haiku adds it).
        const exactEcho =
          toolName === 'Bash' &&
          /^touch (\/root\/escritorio-ia-teste\/)?spike-allow\.txt( && ls -l (\/root\/escritorio-ia-teste\/)?spike-allow\.txt)?$/.test(cmd);
        const sessionScoped = suggestions.map((s) => ({ ...s, destination: 'session' }));
        logEvent('canUseTool', { toolName, command: toolInput.command, exactEcho, suggestions: sessionScoped });
        return exactEcho
          ? { behavior: 'allow', updatedInput: toolInput, updatedPermissions: sessionScoped }
          : deny('Negado pelo spike');
      },
    },
  });

  let turnsDone = 0;
  const prompt = [
    'Rode exatamente este comando no terminal, sem acrescentar nada: touch spike-allow.txt',
    'Agora rode de novo exatamente o mesmo comando, sem acrescentar nada: touch spike-allow.txt',
  ];
  input.push(prompt[0]);
  for await (const msg of q) {
    if (msg.type === 'user' && Array.isArray(msg.message.content)) {
      for (const b of msg.message.content) {
        if (b.type === 'tool_result') logEvent('tool_result', { is_error: b.is_error ?? false, content: b.content });
      }
    } else if (msg.type === 'result') {
      turnsDone += 1;
      logEvent('turn', { turnsDone, promptsSoFar: prompts });
      if (turnsDone === 1) input.push(prompt[1]);
      else input.end();
    }
  }
  q.close();
  logEvent('session-allow check', {
    canUseToolCalls: prompts,
    settingsLocalCreated: !existedBefore && existsSync(settingsFile),
  });
}

async function listOwnScenario() {
  const plain = await listSessions({ dir: TEST_DIR, includeWorktrees: false, limit: 200 });
  const all = await listSessions({ dir: TEST_DIR, includeWorktrees: false, includeProgrammatic: true, limit: 200 });
  logEvent('list-own', { default: plain.length, includeProgrammatic: all.length });
}

const scenarios = { resume: resumeScenario, 'session-allow': sessionAllowScenario, 'list-own': listOwnScenario };
const name = process.argv[process.argv.indexOf('--scenario') + 1];
if (!scenarios[name]) {
  console.error(`unknown scenario: ${name}`);
  process.exit(2);
}
await scenarios[name]();
logEvent('done', name);
process.exit(0);
