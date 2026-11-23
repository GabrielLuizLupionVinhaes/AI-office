import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, type ClientRequest, type ServiceMessage } from '@escritorio-ia/protocol';
import { AgentManager } from '../src/agentManager.js';
import { createDispatcher } from '../src/dispatcher.js';
import { startServer, type ServerHandle } from '../src/server.js';
import { createFakeSdk } from './helpers/fakeSdk.js';
import { sdkResult } from './helpers/sdkFixtures.js';

const TOKEN = 'a'.repeat(64);
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function waitFor(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 3000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Tempo esgotado: ${what}`);
    await sleep(5);
  }
}

class Client {
  readonly messages: ServiceMessage[] = [];
  closed: { code: number } | null = null;

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => this.messages.push(JSON.parse(data.toString()) as ServiceMessage));
    ws.on('close', (code) => {
      this.closed = { code };
    });
    ws.on('error', () => undefined);
  }

  static async connect(port: number): Promise<Client> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const client = new Client(ws);
    cleanups.push(async () => {
      ws.terminate();
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    return client;
  }

  send(message: unknown): void {
    this.ws.send(JSON.stringify(message));
  }

  hello(token = TOKEN, cursors: Record<string, number> = {}, protocolVersion = PROTOCOL_VERSION): void {
    this.send({ type: 'hello', token, protocolVersion, cursors });
  }

  async waitClosed(): Promise<number> {
    await waitFor(() => this.closed !== null, 'fechamento');
    return this.closed!.code;
  }

  async request(id: string, request: ClientRequest): Promise<ServiceMessage> {
    this.send({ type: 'request', id, request });
    const find = () => this.messages.find((m) => m.type === 'response' && m.id === id);
    await waitFor(() => find() !== undefined, `resposta ${id}`);
    return find()!;
  }

  events(agentId?: string) {
    return this.messages.flatMap((m) => (m.type === 'event' && (!agentId || m.envelope.agentId === agentId) ? [m.envelope] : []));
  }
}

async function setup(options: { helloTimeoutMs?: number } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'server-'));
  const fake = createFakeSdk();
  const manager = new AgentManager({
    dataDir: path.join(root, 'data'), sdk: fake.sdk, idleTimeoutMs: 1_800_000, historyImportLimit: 200, isRoot: false,
  });
  const logs: string[] = [];
  const dispatch = createDispatcher({
    manager, sdk: fake.sdk, hostInfo: async () => { throw new Error('falha secreta'); },
  });
  const server: ServerHandle = await startServer({
    manager, dispatch, token: TOKEN, serviceVersion: '9.9.9', helloTimeoutMs: options.helloTimeoutMs, log: (m) => logs.push(m),
  });
  cleanups.push(async () => {
    await server.close();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, fake, manager, server, logs };
}

const newAgent = { name: 'A', model: 'haiku', permissionMode: 'default' } as const;

describe('server', () => {
  it('listens on 127.0.0.1 only', async () => {
    const { server } = await setup();
    expect(server.address).toBe('127.0.0.1');
    expect(server.port).toBeGreaterThan(0);
  });

  it('rejects a wrong token and closes', async () => {
    const { server } = await setup();
    const client = await Client.connect(server.port);
    client.hello('b'.repeat(64));
    expect(await client.waitClosed()).toBe(1008);
    expect(client.messages).toEqual([{ type: 'error', code: 'unauthorized', message: expect.any(String) }]);
  });

  it('does not crash on a multibyte token', async () => {
    const { server } = await setup();
    const bad = await Client.connect(server.port);
    bad.hello('é'.repeat(64)); // 64 caracteres, 128 bytes
    expect(await bad.waitClosed()).toBe(1008);
    expect(bad.messages[0]).toMatchObject({ type: 'error', code: 'unauthorized' });

    const good = await Client.connect(server.port);
    good.hello();
    await waitFor(() => good.messages.some((m) => m.type === 'welcome'), 'welcome');
    expect(good.closed).toBeNull();
  });

  it('closes when hello never arrives', async () => {
    const { server } = await setup({ helloTimeoutMs: 100 });
    const client = await Client.connect(server.port);
    expect(await client.waitClosed()).toBe(1008);
  });

  it('rejects another protocol version', async () => {
    const { server } = await setup();
    const client = await Client.connect(server.port);
    client.hello(TOKEN, {}, PROTOCOL_VERSION + 1);
    expect(await client.waitClosed()).toBe(1008);
    expect(client.messages[0]).toMatchObject({ type: 'error', code: 'protocol_mismatch' });
  });

  it('refuses requests and garbage before hello without answering them', async () => {
    const { server } = await setup();
    const a = await Client.connect(server.port);
    a.send({ type: 'request', id: '1', request: { type: 'agent.list' } });
    expect(await a.waitClosed()).toBe(1008);
    expect(a.messages).toEqual([{ type: 'error', code: 'unauthorized', message: expect.any(String) }]);
    const b = await Client.connect(server.port);
    b.ws.send('isto não é json');
    expect(await b.waitClosed()).toBe(1008);
    expect(b.messages[0]).toMatchObject({ type: 'error', code: 'bad_request' });
  });

  it('welcome lists agents and replays events after each cursor', async () => {
    const { root, server, manager } = await setup();
    const one = await manager.create({ ...newAgent, cwd: root });
    const two = await manager.create({ ...newAgent, name: 'B', cwd: root });
    manager.get(one.agentId).send('um');
    manager.get(two.agentId).send('dois');
    const done = (id: string) => manager.get(id).summary.state === 'idle' && manager.get(id).summary.lastSeq >= 8;
    await waitFor(() => done(one.agentId) && done(two.agentId), 'turnos');

    const client = await Client.connect(server.port);
    client.hello(TOKEN, { [one.agentId]: 3, [two.agentId]: 6, desconhecido: 1 });
    await waitFor(() => client.events(one.agentId).length >= 5 && client.events(two.agentId).length >= 2, 'replay');
    await sleep(30);
    const welcome = client.messages[0]!;
    expect(welcome).toMatchObject({ type: 'welcome', protocolVersion: PROTOCOL_VERSION, serviceVersion: '9.9.9' });
    expect(welcome.type === 'welcome' && welcome.agents.map((a) => a.agentId).sort()).toEqual([one.agentId, two.agentId].sort());
    expect(client.events(one.agentId).map((e) => e.seq)).toEqual([4, 5, 6, 7, 8]);
    expect(client.events(two.agentId).map((e) => e.seq)).toEqual([7, 8]);
  });

  it('replays missing events after a cursor, including request_resolved', async () => {
    const { root, server, manager, fake } = await setup();
    fake.onTurn(async (turn) => {
      await turn.ask('Bash', { command: 'ls' }, { requestId: 'r1' });
      turn.emit(sdkResult('success'));
    });
    const summary = await manager.create({ ...newAgent, cwd: root });
    const agent = manager.get(summary.agentId);
    agent.send('rode');
    await waitFor(() => agent.summary.pending.length > 0, 'pedido pendente');
    const requestSeq = manager.since(summary.agentId, 0).find((e) => e.event.type === 'request')!.seq;
    expect(agent.respond('r1', { kind: 'allow', scope: 'once' })).toEqual({ ok: true });
    await waitFor(() => agent.summary.state === 'idle', 'fim do turno');
    const expected = manager.since(summary.agentId, requestSeq - 1);

    // O cliente reconecta com o cursor anterior ao `request`.
    const client = await Client.connect(server.port);
    client.hello(TOKEN, { [summary.agentId]: requestSeq - 1 });
    await waitFor(() => client.events().length >= expected.length, 'replay');
    await sleep(50); // tempo para um repetido aparecer, se houvesse
    const received = client.events(summary.agentId);
    expect(received.map((e) => e.seq)).toEqual(expected.map((e) => e.seq)); // sem repetidos nem buracos
    expect(received[0]!.event.type).toBe('request');
    expect(received.map((e) => e.event.type)).toContain('request_resolved');
  });

  it('routes a request and reports errors with codes', async () => {
    const { root, server, logs } = await setup();
    const client = await Client.connect(server.port);
    client.hello();
    await waitFor(() => client.messages.length >= 1, 'welcome');

    expect(await client.request('c1', { type: 'agent.create', ...newAgent, cwd: root }))
      .toMatchObject({ type: 'response', id: 'c1', ok: true, result: { name: 'A' } });
    expect(await client.request('l1', { type: 'agent.list' })).toMatchObject({ ok: true, result: [{ name: 'A' }] });
    expect(await client.request('n1', { type: 'agent.send', agentId: 'nope', text: 'x' }))
      .toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await client.request('b1', { type: 'agent.create', ...newAgent, cwd: 'relativo' }))
      .toMatchObject({ ok: false, error: { code: 'bad_request' } });

    // Exceção que não é ServiceError: `internal`, sem vazar a mensagem, registrada no log.
    const internal = await client.request('i1', { type: 'host.info' });
    expect(internal).toMatchObject({ ok: false, error: { code: 'internal' } });
    expect(JSON.stringify(internal)).not.toContain('falha secreta');
    expect(logs.join('\n')).toContain('falha secreta');

    // Mensagem inválida: bad_request, com o id quando houver; a conexão continua.
    client.send({ type: 'request', id: 'x1', request: { type: 'agent.nao_existe' } });
    await waitFor(() => client.messages.some((m) => m.type === 'response' && m.id === 'x1'), 'resposta inválida');
    expect(client.messages.find((m) => m.type === 'response' && m.id === 'x1')).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(client.closed).toBeNull();
  });

  it('broadcasts live events only to authenticated clients', async () => {
    const { root, server, manager } = await setup();
    const authed = await Client.connect(server.port);
    authed.hello();
    await waitFor(() => authed.messages.length >= 1, 'welcome');
    const silent = await Client.connect(server.port); // conectado, sem hello

    const summary = await manager.create({ ...newAgent, cwd: root });
    manager.get(summary.agentId).send('oi');
    await waitFor(() => authed.events().some((e) => e.event.type === 'turn_end'), 'eventos ao vivo');
    expect(authed.messages.some((m) => m.type === 'agent_updated')).toBe(true);
    expect(silent.messages).toEqual([]);
  });

  it('removes the manager subscription when a client closes', async () => {
    const { server, manager } = await setup();
    let subscriptions = 0;
    const original = manager.subscribe.bind(manager);
    manager.subscribe = (listener) => {
      subscriptions += 1;
      const off = original(listener);
      return () => {
        subscriptions -= 1;
        off();
      };
    };
    const client = await Client.connect(server.port);
    client.hello();
    await waitFor(() => subscriptions === 1, 'assinatura');
    client.ws.close();
    await waitFor(() => subscriptions === 0, 'assinatura removida');
  });

  it('a refused socket cannot authenticate or run requests afterwards', async () => {
    const { root, server, manager } = await setup();
    const client = await Client.connect(server.port);
    // Três quadros de uma vez: hello errado, hello certo e um pedido.
    client.hello('b'.repeat(64));
    client.hello();
    client.send({ type: 'request', id: 'c1', request: { type: 'agent.create', ...newAgent, cwd: root } });
    expect(await client.waitClosed()).toBe(1008);
    await sleep(100);
    expect(manager.list()).toEqual([]);
    expect(client.messages).toEqual([{ type: 'error', code: 'unauthorized', message: expect.any(String) }]);
  });

  it('a socket refused for a hello timeout cannot authenticate afterwards', async () => {
    const { root, server, manager } = await setup({ helloTimeoutMs: 50 });
    const client = await Client.connect(server.port);
    await client.waitClosed();
    // O par ignora o close e segue mandando quadros no socket já recusado.
    if (client.ws.readyState === WebSocket.OPEN) {
      client.hello();
      client.send({ type: 'request', id: 'c1', request: { type: 'agent.create', ...newAgent, cwd: root } });
      await sleep(100);
    }
    expect(manager.list()).toEqual([]);
    expect(client.messages.filter((m) => m.type !== 'error')).toEqual([]);
  });
});
