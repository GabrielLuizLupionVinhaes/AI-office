// Task 6: spike client — reads server.json over ssh, opens the tunnel and speaks the spike protocol.
// --approve only allows read-only tools; everything else is denied.
import net from 'node:net';
import WebSocket from 'ws';
import { openTunnel, runSsh } from './ssh.mjs';

const READ_ONLY_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS']);

function parseArgs(argv) {
  const opts = { approve: false, noPrompt: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--prompt') opts.prompt = argv[++i];
    else if (a === '--approve') opts.approve = true;
    else if (a === '--no-prompt') opts.noPrompt = true;
    else if (a === '--detach-after-ms') opts.detachAfterMs = Number(argv[++i]);
    else if (a === '--from-seq') opts.fromSeq = Number(argv[++i]);
  }
  return opts;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForPort(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ok = await new Promise((resolve) => {
      const sock = net.connect(port, '127.0.0.1');
      sock.once('connect', () => {
        sock.destroy();
        resolve(true);
      });
      sock.once('error', () => resolve(false));
    });
    if (ok) return;
    if (Date.now() > deadline) throw new Error(`tunnel port ${port} not ready after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

function describe(event) {
  if (event.kind === 'permission_request') return `permission_request ${event.data.toolName}`;
  const m = event.data;
  if (m.type === 'stream_event') {
    const d = m.event?.delta;
    return d?.type === 'text_delta' ? `text_delta ${JSON.stringify(d.text).slice(0, 40)}` : `stream ${m.event?.type}`;
  }
  return [m.type, m.subtype, m.state].filter(Boolean).join('/');
}

const opts = parseArgs(process.argv.slice(2));
const replayMode = Number.isFinite(opts.fromSeq);
const info = JSON.parse((await runSsh('cat ~/.escritorio-ia/spike/server.json')).stdout);
const localPort = await freePort();
const tunnel = openTunnel(localPort, info.port);
tunnel.stderr.on('data', (d) => process.stderr.write(`[tunnel] ${d}`));
await waitForPort(localPort, 10000);

const t0 = Date.now();
const elapsed = () => `+${Date.now() - t0}ms`;
let lastSeq = replayMode ? opts.fromSeq : 0;
let baseline = null;
let gaps = 0;
let printed = 0;
let promptSentAt = null;
let firstDeltaAt = null;
let text = '';

function finish(code = 0) {
  ws.terminate();
  tunnel.kill();
  process.exit(code);
}

const ws = new WebSocket(`ws://127.0.0.1:${localPort}`);
ws.on('open', () => {
  // Prompt mode asks for no replay (live events only); replay mode asks for everything after --from-seq.
  ws.send(JSON.stringify({ type: 'hello', token: info.token, lastSeq: replayMode ? opts.fromSeq : Number.MAX_SAFE_INTEGER }));
});
ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.type === 'error') {
    console.log(`[${elapsed()}] error ${msg.message}`);
    return;
  }
  if (msg.type === 'welcome') {
    baseline = msg.lastSeq;
    if (!replayMode) lastSeq = baseline;
    console.log(`[${elapsed()}] welcome serverSeq=${baseline}`);
    if (!opts.noPrompt && opts.prompt) {
      ws.send(JSON.stringify({ type: 'prompt', text: opts.prompt }));
      promptSentAt = Date.now();
    }
    if (opts.detachAfterMs) {
      setTimeout(() => {
        console.log(`[${elapsed()}] detaching lastSeq=${lastSeq}`);
        finish(0);
      }, opts.detachAfterMs);
    }
    return;
  }
  if (msg.type !== 'event') return;

  if (msg.seq !== lastSeq + 1) gaps += 1;
  lastSeq = msg.seq;
  const m = msg.data;
  const isDelta = m?.type === 'stream_event' && m.event?.delta?.type === 'text_delta';
  if (isDelta) {
    text += m.event.delta.text;
    if (firstDeltaAt === null) firstDeltaAt = Date.now();
  }
  if (printed < 12 || !isDelta) {
    console.log(`[${elapsed()}] #${msg.seq} ${describe(msg)}`);
    printed += 1;
  }

  if (msg.kind === 'permission_request' && opts.approve) {
    const allow = READ_ONLY_TOOLS.has(msg.data.toolName);
    ws.send(JSON.stringify({ type: 'permission', id: msg.data.id, allow }));
    console.log(`[${elapsed()}] permission ${allow ? 'allowed' : 'denied'} (${msg.data.toolName})`);
  }

  if (m?.type === 'result') {
    console.log(
      JSON.stringify({
        result: m.subtype,
        firstDeltaMs: promptSentAt && firstDeltaAt ? firstDeltaAt - promptSentAt : null,
        totalMs: promptSentAt ? Date.now() - promptSentAt : null,
        text: text.replace(/\s+/g, ' ').slice(0, 300),
        lastSeq,
        gaps,
      }),
    );
    if (replayMode) console.log(gaps === 0 ? 'REPLAY_OK' : `REPLAY_GAPS ${gaps}`);
    finish(0);
  }
});
ws.on('close', () => console.log(`[${elapsed()}] socket closed`));
