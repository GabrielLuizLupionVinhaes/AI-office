// Task 6: minimal agent host — one long-lived SDK session, WebSocket on 127.0.0.1 with a token,
// every SDK message stored as a numbered event and replayed to clients that reconnect.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { WebSocketServer } from 'ws';
import { createInputQueue } from './lib/inputQueue.mjs';
import { SPIKE_OPTIONS, TEST_DIR } from './lib/options.mjs';

const SPIKE_DIR = posix.join(process.env.HOME, '.escritorio-ia', 'spike');
const token = randomBytes(32).toString('hex');
const events = [];
const clients = new Set();
const pendingPermissions = new Map();
let seq = 0;

const log = (line) => appendFileSync(posix.join(SPIKE_DIR, 'server.log'), `${new Date().toISOString()} ${line}\n`);

function record(kind, data) {
  const event = { type: 'event', seq: ++seq, at: Date.now(), kind, data };
  events.push(event);
  const payload = JSON.stringify(event);
  for (const ws of clients) ws.send(payload);
}

const input = createInputQueue();
const q = query({
  prompt: input.iterable,
  options: {
    ...SPIKE_OPTIONS,
    cwd: TEST_DIR,
    model: 'haiku',
    permissionMode: 'default',
    includePartialMessages: true,
    env: { ...process.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' },
    canUseTool: (toolName, toolInput, { signal: _signal, ...rest }) =>
      new Promise((resolve) => {
        const id = rest.requestId ?? randomBytes(8).toString('hex');
        pendingPermissions.set(id, { resolve, toolInput });
        record('permission_request', {
          id,
          toolName,
          input: toolInput,
          displayName: rest.displayName,
          description: rest.description,
        });
        log(`permission_request ${toolName}`);
      }),
  },
});

(async () => {
  try {
    for await (const msg of q) {
      record('sdk', msg);
      if (msg.type === 'result') log(`result ${msg.subtype}`);
    }
  } catch (err) {
    log(`query ended: ${err}`);
  }
})();

const tokenMatches = (candidate) =>
  typeof candidate === 'string' &&
  candidate.length === token.length &&
  timingSafeEqual(Buffer.from(candidate), Buffer.from(token));

const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });

wss.on('listening', () => {
  const { port } = wss.address();
  writeFileSync(
    posix.join(SPIKE_DIR, 'server.json'),
    JSON.stringify({ pid: process.pid, port, token, startedAt: new Date().toISOString() }),
    { mode: 0o600 },
  );
  log(`listening on 127.0.0.1:${port} pid ${process.pid}`);
});

wss.on('connection', (ws) => {
  let authenticated = false;
  const reply = (msg) => ws.send(JSON.stringify(msg));

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      reply({ type: 'error', message: 'invalid json' });
      return;
    }

    if (!authenticated) {
      if (msg.type !== 'hello' || !tokenMatches(msg.token)) {
        reply({ type: 'error', message: 'unauthorized' });
        ws.close();
        return;
      }
      authenticated = true;
      const lastSeq = Number.isFinite(msg.lastSeq) ? msg.lastSeq : 0;
      reply({ type: 'welcome', lastSeq: seq });
      for (const event of events) if (event.seq > lastSeq) reply(event);
      clients.add(ws);
      log(`client connected (replay after seq ${lastSeq})`);
      return;
    }

    if (msg.type === 'prompt' && typeof msg.text === 'string') {
      log('prompt received');
      input.push(msg.text);
    } else if (msg.type === 'permission') {
      const pending = pendingPermissions.get(msg.id);
      if (!pending) {
        reply({ type: 'error', message: `unknown permission ${msg.id}` });
        return;
      }
      pendingPermissions.delete(msg.id);
      pending.resolve(
        msg.allow
          ? { behavior: 'allow', updatedInput: pending.toolInput }
          : { behavior: 'deny', message: 'Negado pelo usuário' },
      );
      log(`permission ${msg.allow ? 'allowed' : 'denied'}`);
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
    log('client disconnected');
  });
});

process.on('SIGTERM', () => {
  log('SIGTERM');
  input.end();
  q.close();
  wss.close();
  process.exit(0);
});
