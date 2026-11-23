import { createHash, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import {
  PROTOCOL_VERSION, parseClientMessage,
  type ClientRequest, type ErrorCode, type ServiceMessage,
} from '@escritorio-ia/protocol';
import type { AgentManager } from './agentManager.js';
import type { Dispatch } from './dispatcher.js';
import { ServiceError } from './errors.js';

export interface ServerHandle { port: number; address: string; close(): Promise<void> }

export interface ServerDeps {
  manager: AgentManager; dispatch: Dispatch; token: string; serviceVersion: string;
  port?: number; helloTimeoutMs?: number;
  log?: (message: string) => void;
}

const BIND_ADDRESS = '127.0.0.1';
const MAX_PAYLOAD = 1_048_576;
const DEFAULT_HELLO_TIMEOUT_MS = 5000;
const POLICY_VIOLATION = 1008;
const CLOSE_GRACE_MS = 1000; // quanto esperar o par responder ao close; depois o socket é encerrado à força

const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

/** Compara pelos SHA-256 (tamanho fixo): nunca lança, qualquer que seja o conteúdo do valor recebido. */
function tokenMatches(expected: Buffer, received: string): boolean {
  return timingSafeEqual(expected, digest(received));
}

function decode(data: RawData, isBinary: boolean): unknown {
  if (isBinary) return undefined;
  try {
    const text = Array.isArray(data) ? Buffer.concat(data).toString('utf8') : Buffer.from(data as Buffer).toString('utf8');
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function startServer(deps: ServerDeps): Promise<ServerHandle> {
  const log = deps.log ?? ((message: string) => console.error(message));
  const helloTimeoutMs = deps.helloTimeoutMs ?? DEFAULT_HELLO_TIMEOUT_MS;
  const expectedDigest = digest(deps.token);
  const wss = new WebSocketServer({ host: BIND_ADDRESS, port: deps.port ?? 0, maxPayload: MAX_PAYLOAD });

  await new Promise<void>((resolve, reject) => {
    wss.once('listening', resolve);
    wss.once('error', reject);
  });
  wss.on('error', (error) => log(`[servidor] erro: ${error.message}`));

  const send = (ws: WebSocket, message: ServiceMessage): void => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };
  const refuse = (ws: WebSocket, code: ErrorCode, message: string): void => {
    send(ws, { type: 'error', code, message });
    ws.close(POLICY_VIOLATION, code);
    const killer = setTimeout(() => ws.terminate(), CLOSE_GRACE_MS);
    ws.once('close', () => clearTimeout(killer));
  };

  wss.on('connection', (ws) => {
    let unsubscribe: (() => void) | null = null;
    let authenticated = false;
    let refused = false;

    ws.on('error', (error) => log(`[servidor] erro no socket: ${error.message}`));
    const helloTimer = setTimeout(() => {
      if (!authenticated) deny('unauthorized', 'O hello não chegou a tempo.');
    }, helloTimeoutMs);
    ws.on('close', () => {
      clearTimeout(helloTimer);
      unsubscribe?.();
      unsubscribe = null;
    });

    const deny = (code: ErrorCode, message: string): void => {
      refused = true; // a recusa é definitiva: o que chegar depois neste socket é ignorado
      refuse(ws, code, message);
    };

    const handleHello = (token: string, protocolVersion: number, cursors: Record<string, number>): void => {
      if (!tokenMatches(expectedDigest, token)) return deny('unauthorized', 'Token inválido.');
      if (protocolVersion !== PROTOCOL_VERSION) {
        return deny('protocol_mismatch', `Versão do protocolo não suportada (o serviço usa a ${PROTOCOL_VERSION}).`);
      }
      authenticated = true;
      clearTimeout(helloTimer);
      // Tudo abaixo é síncrono: nenhum evento ao vivo cai entre o replay e a assinatura.
      send(ws, { type: 'welcome', protocolVersion: PROTOCOL_VERSION, serviceVersion: deps.serviceVersion, agents: deps.manager.list() });
      for (const [agentId, cursor] of Object.entries(cursors)) {
        let missed;
        try {
          missed = deps.manager.since(agentId, cursor);
        } catch {
          continue; // agente desconhecido ou fechado: o cliente o descobre pela lista do welcome
        }
        for (const envelope of missed) send(ws, { type: 'event', envelope });
      }
      unsubscribe = deps.manager.subscribe({
        onEvent: (envelope) => send(ws, { type: 'event', envelope }),
        onAgent: (agent) => send(ws, { type: 'agent_updated', agent }),
      });
    };

    const handleRequest = async (id: string, request: ClientRequest): Promise<void> => {
      let message: ServiceMessage;
      try {
        message = { type: 'response', id, ok: true, result: await deps.dispatch(request) };
      } catch (error) {
        if (error instanceof ServiceError) {
          message = { type: 'response', id, ok: false, error: { code: error.code, message: error.message } };
        } else {
          log(`[servidor] erro interno em ${request.type}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
          message = { type: 'response', id, ok: false, error: { code: 'internal', message: 'Erro interno do serviço.' } };
        }
      }
      send(ws, message);
    };

    ws.on('message', (data, isBinary) => {
      if (refused || ws.readyState !== ws.OPEN) return;
      const raw = decode(data, isBinary);
      const parsed = parseClientMessage(raw);
      if (!authenticated) {
        if (!parsed.ok) return deny('bad_request', 'Mensagem inicial inválida.');
        if (parsed.value.type !== 'hello') return deny('unauthorized', 'Envie o hello primeiro.');
        return handleHello(parsed.value.token, parsed.value.protocolVersion, parsed.value.cursors);
      }
      if (!parsed.ok) {
        const id = typeof (raw as { id?: unknown } | undefined)?.id === 'string' ? (raw as { id: string }).id : '';
        return send(ws, { type: 'response', id, ok: false, error: { code: 'bad_request', message: parsed.error } });
      }
      if (parsed.value.type === 'hello') {
        return send(ws, { type: 'error', code: 'bad_request', message: 'O hello já foi enviado.' });
      }
      void handleRequest(parsed.value.id, parsed.value.request);
    });
  });

  const address = wss.address();
  if (typeof address === 'string' || address === null) throw new Error('Endereço do servidor indisponível.');
  return {
    port: address.port,
    address: address.address,
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close(() => resolve());
      }),
  };
}
