// Cliente de linha de comando do serviço (desenvolvimento): lê o server.json pelo ssh, abre o túnel,
// faz o hello e executa um comando. Uso: ESCRITORIO_SSH_PW=... node tools/service-cli.mjs <comando> [args]
import { createServer } from 'node:net';
import WebSocket from 'ws';

const USAGE = `Uso: node tools/service-cli.mjs <comando> [args] [--approve-once]
  info | dirs <caminho> | sessions <dir> | agents | create <cwd> <nome> [modelo] [modo]
  send <agentId> <texto> | watch <agentId> [cursor] | interrupt <agentId>
  model <agentId> <modelo> | mode <agentId> <modo> | close <agentId>`;
const PROTOCOL_VERSION = 1;
const TURN_TIMEOUT_MS = 30 * 60_000;

const argv = process.argv.slice(2);
const approveOnce = argv.includes('--approve-once');
const [command, ...args] = argv.filter((a) => a !== '--approve-once');

const ARITY = {
  info: 0, dirs: 1, sessions: 1, agents: 0, create: 2, send: 2, watch: 1, interrupt: 1, model: 2, mode: 2, close: 1,
};
if (!command || !(command in ARITY) || args.length < ARITY[command]) {
  console.error(USAGE);
  process.exit(2);
}
if (!process.env.ESCRITORIO_SSH_PW) {
  console.error('ESCRITORIO_SSH_PW não está definida; defina a senha do ssh antes de usar esta ferramenta.');
  process.exit(1);
}

const { runSsh, openTunnel } = await import('../spikes/fase0/local/ssh.mjs');

const out = (value) => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function connect(port, token, cursors) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 20000;
    const attempt = () => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      let opened = false;
      ws.once('open', () => {
        opened = true;
        ws.send(JSON.stringify({ type: 'hello', token, protocolVersion: PROTOCOL_VERSION, cursors }));
      });
      ws.once('error', (error) => {
        if (opened) return reject(error);
        if (Date.now() > deadline) return reject(new Error(`túnel indisponível: ${error.message}`));
        setTimeout(attempt, 300); // o túnel ainda pode estar subindo
      });
      ws.on('message', function onMessage(data) {
        const message = JSON.parse(data.toString());
        if (message.type === 'welcome') {
          ws.off('message', onMessage);
          resolve({ ws, welcome: message });
        } else if (message.type === 'error') {
          reject(new Error(`${message.code}: ${message.message}`));
        }
      });
    };
    attempt();
  });
}

let tunnel = null;
let ws = null;
try {
  const info = await runSsh('cat ~/.escritorio-ia/service/server.json');
  if (info.code !== 0) throw new Error(`não foi possível ler o server.json (o serviço está rodando?): ${info.stderr.trim()}`);
  const server = JSON.parse(info.stdout);

  const localPort = await freePort();
  tunnel = openTunnel(localPort, server.port);
  tunnel.stderr?.on('data', (d) => process.stderr.write(d));

  const cursors = command === 'watch' && args[1] !== undefined ? { [args[0]]: Number(args[1]) } : {};
  const connection = await connect(localPort, server.token, cursors);
  ws = connection.ws;

  let nextId = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.on('message', (data) => {
    const message = JSON.parse(data.toString());
    if (message.type === 'response') {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      if (!entry) return;
      if (message.ok) entry.resolve(message.result);
      else entry.reject(new Error(`${message.error.code}: ${message.error.message}`));
    } else {
      for (const listener of listeners) listener(message);
    }
  });
  const request = (body) =>
    new Promise((resolve, reject) => {
      const id = String(++nextId);
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ type: 'request', id, request: body }));
    });

  const respond = (agentId, requestId, decision) =>
    request({ type: 'agent.respond', agentId, requestId, decision });

  async function send(agentId, text) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('turno não terminou a tempo')), TURN_TIMEOUT_MS);
      const handle = (message) => {
        if (message.type !== 'event' || message.envelope.agentId !== agentId) return;
        const { event } = message.envelope;
        out(event);
        if (event.type === 'request') {
          const { requestId, kind } = event.request;
          const decision = approveOnce && kind === 'permission'
            ? { kind: 'allow', scope: 'once' }
            : { kind: 'deny', message: 'negado pela ferramenta de desenvolvimento' };
          console.error(`[pedido ${requestId} (${kind}): ${decision.kind}]`);
          respond(agentId, requestId, decision).catch((e) => console.error(e.message));
        } else if (event.type === 'turn_end') {
          clearTimeout(timer);
          listeners.delete(handle);
          resolve();
        }
      };
      listeners.add(handle);
      request({ type: 'agent.send', agentId, text }).catch((e) => {
        clearTimeout(timer);
        listeners.delete(handle);
        reject(e);
      });
    });
  }

  switch (command) {
    case 'info': out(await request({ type: 'host.info' })); break;
    case 'dirs': out(await request({ type: 'fs.listDirs', path: args[0] })); break;
    case 'sessions': out(await request({ type: 'sessions.list', dir: args[0], offset: 0, limit: 20 })); break;
    case 'agents': out(connection.welcome.agents); break;
    case 'create':
      out(await request({
        type: 'agent.create', cwd: args[0], name: args[1], model: args[2] ?? 'default', permissionMode: args[3] ?? 'default',
      }));
      break;
    case 'send': await send(args[0], args[1]); break;
    case 'watch': {
      out(connection.welcome.agents.find((a) => a.agentId === args[0]) ?? '(agente não está na lista)');
      listeners.add((m) => { if (m.type === 'event' || m.type === 'agent_updated') out(m); });
      await new Promise((resolve) => {
        process.once('SIGINT', resolve);
        ws.once('close', resolve);
      });
      break;
    }
    case 'interrupt': out(await request({ type: 'agent.interrupt', agentId: args[0] })); break;
    case 'model': out(await request({ type: 'agent.setModel', agentId: args[0], model: args[1] })); break;
    case 'mode': out(await request({ type: 'agent.setMode', agentId: args[0], mode: args[1] })); break;
    case 'close': out(await request({ type: 'agent.close', agentId: args[0] })); break;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  try { ws?.terminate(); } catch { /* já fechado */ }
  tunnel?.kill();
}
