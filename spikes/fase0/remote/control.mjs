// Task 4: chat controls — permissions, questions, plan mode, model/mode switches, interrupt, bypass as root.
// Safety: every scenario denies any tool it does not need; writes are only allowed inside TEST_DIR.
import { readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { createInputQueue } from './lib/inputQueue.mjs';
import { logEvent } from './lib/log.mjs';
import { SPIKE_OPTIONS, TEST_DIR } from './lib/options.mjs';

const HELLO = posix.join(TEST_DIR, 'hello.txt');
const deny = (message) => ({ behavior: 'deny', message });
const insideTestDir = (filePath) =>
  typeof filePath === 'string' && posix.resolve(TEST_DIR, filePath).startsWith(`${TEST_DIR}/`);
const textOf = (msg) =>
  msg.message.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');

function createSession({ decide, options = {} }) {
  const input = createInputQueue();
  const deltaListeners = [];
  let pendingTurn = null;
  let turnText = '';

  const q = query({
    prompt: input.iterable,
    options: {
      ...SPIKE_OPTIONS,
      cwd: TEST_DIR,
      model: 'haiku',
      permissionMode: 'default',
      includePartialMessages: true,
      env: { ...process.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' },
      canUseTool: async (toolName, toolInput, { signal: _signal, ...rest }) => {
        logEvent('canUseTool', { toolName, input: toolInput, options: rest });
        const decision = await decide(toolName, toolInput);
        logEvent('decision', decision);
        return decision;
      },
      ...options,
    },
  });

  const pump = (async () => {
    for await (const msg of q) {
      const kind = `${msg.type}/${msg.subtype ?? ''}`;
      if (kind.includes('session_state')) {
        logEvent('session_state', msg);
      } else if (msg.type === 'system' && msg.subtype === 'init') {
        logEvent('init', { session_id: msg.session_id, model: msg.model, permissionMode: msg.permissionMode });
      } else if (msg.type === 'stream_event') {
        const e = msg.event;
        if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
          for (const fn of deltaListeners) fn(e.delta.text);
        }
      } else if (msg.type === 'assistant') {
        const tools = msg.message.content
          .filter((b) => b.type === 'tool_use')
          .map((b) => ({ id: b.id, name: b.name, input: b.input }));
        const text = textOf(msg);
        turnText += text;
        logEvent('assistant', { session_id: msg.session_id, model: msg.message.model, text, tools });
      } else if (msg.type === 'user') {
        const content = Array.isArray(msg.message.content) ? msg.message.content : [];
        const results = content
          .filter((b) => b.type === 'tool_result')
          .map((b) => ({ tool_use_id: b.tool_use_id, is_error: b.is_error ?? false, content: b.content }));
        if (results.length) logEvent('tool_result', results);
      } else if (msg.type === 'result') {
        logEvent('result', {
          subtype: msg.subtype,
          is_error: msg.is_error,
          num_turns: msg.num_turns,
          stop_reason: msg.stop_reason,
          terminal_reason: msg.terminal_reason,
          permission_denials: msg.permission_denials,
          session_id: msg.session_id,
          result: msg.result,
        });
        const turn = pendingTurn;
        pendingTurn = null;
        turn?.resolve({ result: msg, text: turnText });
        turnText = '';
      } else if (msg.type !== 'rate_limit_event') {
        logEvent('other', { type: msg.type, subtype: msg.subtype });
      }
    }
  })();

  return {
    q,
    send(text, timeoutMs = 180000) {
      logEvent('send', text);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`turn timed out: ${text}`)), timeoutMs);
        pendingTurn = {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
        };
        input.push(text);
      });
    },
    onDelta(fn) {
      deltaListeners.push(fn);
    },
    async close() {
      input.end();
      q.close();
      await pump.catch((err) => logEvent('pump ended', String(err)));
    },
  };
}

const scenarios = {
  async permission() {
    let turn = 0;
    const s = createSession({
      decide: (toolName, input) => {
        if (turn === 1 && (toolName === 'Write' || toolName === 'Edit') && insideTestDir(input.file_path)) {
          return { behavior: 'allow', updatedInput: input };
        }
        return deny(turn === 2 ? 'Não autorizado no teste' : 'Negado pelo spike');
      },
    });
    turn = 1;
    // Haiku picked Bash (printf > file) for the plain prompt; name the Write tool so the allow path is exercised.
    await s.send('Use a ferramenta Write para criar o arquivo criado-pelo-spike.txt com o conteúdo ok.');
    turn = 2;
    await s.send('Apague o arquivo criado-pelo-spike.txt.');
    await s.close();
  },

  async question() {
    const s = createSession({
      decide: (toolName, input) => {
        if (toolName !== 'AskUserQuestion') return deny('Negado pelo spike');
        const question = input.questions[0].question;
        return { behavior: 'allow', updatedInput: { ...input, answers: { [question]: 'Verde' } } };
      },
    });
    const { text } = await s.send(
      'Use a ferramenta AskUserQuestion para me perguntar se prefiro azul ou verde, e depois diga qual eu escolhi.',
    );
    logEvent('question check', { mentionsVerde: /verde/i.test(text) });
    await s.close();
  },

  async plan() {
    const s = createSession({
      decide: (toolName, input) => {
        if (toolName === 'ExitPlanMode') {
          logEvent('plan length', String(input.plan ?? '').length);
          return deny('Ainda não');
        }
        return deny('Negado pelo spike');
      },
    });
    await s.q.initializationResult();
    await s.q.setPermissionMode('plan');
    await s.send('Planeje como adicionar a linha tchau ao hello.txt.');
    await s.close();
    logEvent('plan check', { hello: readFileSync(HELLO, 'utf8') });
  },

  async model() {
    const s = createSession({ decide: () => deny('Negado pelo spike') });
    await s.send('Diga oi.');
    await s.q.setModel('sonnet');
    await s.send('Diga oi de novo.');
    await s.close();
  },

  async mode() {
    let canUseToolCalls = 0;
    const s = createSession({
      decide: () => {
        canUseToolCalls += 1;
        return deny('Negado pelo spike');
      },
    });
    await s.q.initializationResult();
    await s.q.setPermissionMode('acceptEdits');
    await s.send('Adicione a linha tchau ao final do hello.txt.');
    await s.close();
    logEvent('mode check', { canUseToolCalls, hello: readFileSync(HELLO, 'utf8') });
    writeFileSync(HELLO, 'ola\n');
    logEvent('mode restored', { hello: readFileSync(HELLO, 'utf8') });
  },

  async interrupt() {
    const s = createSession({ decide: () => deny('Negado pelo spike') });
    let deltas = 0;
    s.onDelta(() => {
      deltas += 1;
      if (deltas === 20) {
        s.q
          .interrupt()
          .then((r) => logEvent('interrupt() returned', r ?? null))
          .catch((err) => logEvent('interrupt() error', String(err)));
      }
    });
    const first = await s.send('Conte de 1 a 300, um número por linha.');
    logEvent('after interrupt', { subtype: first.result.subtype, session_id: first.result.session_id, deltas });
    const second = await s.send('Diga apenas: voltei');
    logEvent('interrupt check', {
      sameSession: second.result.session_id === first.result.session_id,
      saysVoltei: /voltei/i.test(second.text),
    });
    await s.close();
  },

  async bypass() {
    try {
      const q = query({
        prompt: 'Diga oi.',
        options: {
          ...SPIKE_OPTIONS,
          cwd: TEST_DIR,
          model: 'haiku',
          permissionMode: 'bypassPermissions',
          allowDangerouslySkipPermissions: true,
        },
      });
      for await (const msg of q) {
        if (msg.type === 'system' && msg.subtype === 'init') {
          logEvent('bypass init', { permissionMode: msg.permissionMode });
        } else if (msg.type === 'result') {
          logEvent('bypass result', { subtype: msg.subtype, is_error: msg.is_error, result: msg.result });
        }
      }
    } catch (err) {
      logEvent('bypass ERROR', String(err));
    }
  },
};

const name = process.argv[process.argv.indexOf('--scenario') + 1];
if (!scenarios[name]) {
  console.error(`unknown scenario: ${name}. Use one of: ${Object.keys(scenarios).join(', ')}`);
  process.exit(2);
}
await scenarios[name]();
logEvent('done', name);
process.exit(0);
