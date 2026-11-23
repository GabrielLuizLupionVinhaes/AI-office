// Task 5: list, read and fork-ask old conversations of /root/orbit-gabriel.
// Read-only on the project: plan mode, write/exec tools removed, every permission denied, one turn, no persistence.
import { getSessionMessages, listSessions, query } from '@anthropic-ai/claude-agent-sdk';
import { logEvent } from './lib/log.mjs';
import { SPIKE_OPTIONS } from './lib/options.mjs';

const DIR = '/root/orbit-gabriel';
const clip = (s, n) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').slice(0, n) : s);
const [, , command, sessionId] = process.argv;

function userText(message) {
  const content = message?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join(' ');
  }
  return '';
}

async function list() {
  const plain = await listSessions({ dir: DIR, limit: 50 });
  const withProgrammatic = await listSessions({ dir: DIR, limit: 50, includeProgrammatic: true });
  const ownFolderOnly = await listSessions({ dir: DIR, limit: 200, includeWorktrees: false });
  logEvent('counts', { default: plain.length, includeProgrammatic: withProgrammatic.length });
  logEvent('includeWorktrees:false', {
    count: ownFolderOnly.length,
    cwds: [...new Set(ownFolderOnly.map((s) => s.cwd))],
  });
  logEvent('session keys', Object.keys(plain[0] ?? withProgrammatic[0] ?? {}));
  for (const s of withProgrammatic) {
    const inDefault = plain.some((p) => p.sessionId === s.sessionId);
    console.log(
      [
        s.sessionId,
        inDefault ? 'default' : 'programmatic-only',
        new Date(s.lastModified).toISOString(),
        s.fileSize ?? '?',
        s.cwd ?? '?',
        clip(s.customTitle ?? s.summary, 60),
      ].join(' | '),
    );
  }
}

async function read(id) {
  const messages = await getSessionMessages(id, { dir: DIR });
  const counts = {};
  for (const m of messages) counts[m.type] = (counts[m.type] ?? 0) + 1;
  const prompts = messages.filter((m) => m.type === 'user').map(userText).filter((t) => t.trim());
  logEvent('read', {
    total: messages.length,
    counts,
    messageKeys: Object.keys(messages[0] ?? {}),
    firstPrompt: clip(prompts[0], 100),
    lastPrompt: clip(prompts.at(-1), 100),
  });
}

async function forkAsk(id) {
  const q = query({
    prompt: 'Em uma frase, sem usar ferramentas: qual foi o último assunto desta conversa?',
    options: {
      ...SPIKE_OPTIONS,
      resume: id,
      forkSession: true,
      persistSession: false,
      permissionMode: 'plan',
      cwd: DIR,
      model: 'haiku',
      maxTurns: 1,
      disallowedTools: ['Bash', 'Write', 'Edit', 'NotebookEdit', 'Agent', 'Task', 'WebFetch', 'WebSearch'],
      canUseTool: async (toolName) => {
        logEvent('canUseTool (denied)', toolName);
        return { behavior: 'deny', message: 'Negado pelo spike' };
      },
    },
  });
  let newSessionId = null;
  let text = '';
  for await (const msg of q) {
    if (msg.type === 'system' && msg.subtype === 'init') newSessionId = msg.session_id;
    else if (msg.type === 'assistant') {
      const tools = msg.message.content.filter((b) => b.type === 'tool_use').map((b) => b.name);
      if (tools.length) logEvent('assistant tool_use', tools);
      text += msg.message.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('');
    } else if (msg.type === 'result') {
      logEvent('result', { subtype: msg.subtype, is_error: msg.is_error, session_id: msg.session_id });
    }
  }
  logEvent('fork-ask', { originalId: id, newSessionId, differs: newSessionId !== id, answer: clip(text, 200) });
}

if (command === '--list') await list();
else if (command === '--read') await read(sessionId);
else if (command === '--fork-ask') await forkAsk(sessionId);
else {
  console.error('usage: sessions.mjs --list | --read <id> | --fork-ask <id>');
  process.exit(2);
}
