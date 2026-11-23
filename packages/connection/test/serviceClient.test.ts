import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import {
  PROTOCOL_VERSION, type AgentSummary, type EventEnvelope, type ServiceMessage,
} from "@escritorio-ia/protocol";
import { runService } from "../../service/src/main.js";
import { createFakeSdk } from "../../service/test/helpers/fakeSdk.js";
import { ServiceClient, ServiceRequestError } from "../src/serviceClient.js";

const tmpDirs: string[] = [];
const stops: Array<() => Promise<void>> = [];
const clients: ServiceClient[] = [];
const fakes: WebSocketServer[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const w of fakes.splice(0)) {
    for (const ws of w.clients) ws.terminate();
    await new Promise<void>((r) => w.close(() => r()));
  }
  for (const stop of stops.splice(0)) await stop();
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function startService(): Promise<{ url: string; token: string }> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "escritorio-client-"));
  tmpDirs.push(home);
  const service = await runService({ home, sdk: createFakeSdk().sdk, heartbeatMs: 50, isRoot: false });
  stops.push(service.stop);
  const { token } = JSON.parse(fs.readFileSync(path.join(home, "service", "server.json"), "utf8")) as { token: string };
  return { url: `ws://127.0.0.1:${service.port}`, token };
}

function newClient(
  url: string, token: string, cursors = new Map<string, number>(), requestTimeoutMs?: number,
): ServiceClient {
  const client = new ServiceClient({ url, token, cursors, requestTimeoutMs });
  clients.push(client);
  return client;
}

async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("condição não atingida a tempo");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const envelope = (agentId: string, seq: number): EventEnvelope => ({
  agentId, seq, at: 0, event: { type: "state", state: "idle" },
});

/** Serviço malcomportado: responde ao hello com um welcome e deixa o teste dirigir o resto. */
async function fakeServer(onHello: (send: (m: ServiceMessage) => void) => void): Promise<string> {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  fakes.push(wss);
  await new Promise<void>((r) => wss.once("listening", () => r()));
  wss.on("connection", (ws: WebSocket) => {
    const send = (m: ServiceMessage): void => ws.send(JSON.stringify(m));
    ws.on("message", (data) => {
      const msg = JSON.parse(String(data)) as { type: string };
      if (msg.type === "hello") {
        send({ type: "welcome", protocolVersion: PROTOCOL_VERSION, serviceVersion: "t", agents: [] });
        onHello(send);
      }
    });
  });
  return `ws://127.0.0.1:${(wss.address() as { port: number }).port}`;
}

const create = { type: "agent.create", name: "A1", cwd: os.tmpdir(), model: "haiku", permissionMode: "default" } as const;

describe("ServiceClient", () => {
  it("connects, lists agents and creates one", async () => {
    const { url, token } = await startService();
    const client = newClient(url, token);
    expect(await client.connect()).toEqual([]);
    const agent = await client.request<AgentSummary>(create);
    expect(agent.name).toBe("A1");
    expect(await client.request<AgentSummary[]>({ type: "agent.list" })).toHaveLength(1);
  });

  it("receives the event stream of a scripted turn", async () => {
    const { url, token } = await startService();
    const client = newClient(url, token);
    const events: EventEnvelope[] = [];
    client.on("event", (e) => events.push(e));
    await client.connect();
    const agent = await client.request<AgentSummary>(create);
    await client.request({ type: "agent.send", agentId: agent.agentId, text: "oi" });
    await until(() => events.some((e) => e.event.type === "turn_end"));
    const seqs = events.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(events.some((e) => e.event.type === "assistant_message")).toBe(true);
    expect(client.cursors.get(agent.agentId)).toBe(seqs[seqs.length - 1]);
  });

  it("drops envelopes at or below the cursor", async () => {
    const url = await fakeServer((send) => {
      for (const seq of [1, 2, 3, 3, 2, 4]) send({ type: "event", envelope: envelope("a", seq) });
    });
    const cursors = new Map([["a", 2]]);
    const client = newClient(url, "t", cursors);
    const seqs: number[] = [];
    client.on("event", (e) => seqs.push(e.seq));
    await client.connect();
    await until(() => seqs.length >= 2);
    await new Promise((r) => setTimeout(r, 30));
    expect(seqs).toEqual([3, 4]);
    expect(cursors.get("a")).toBe(4);
    expect(client.cursors).toBe(cursors);
  });

  it("rejects requests after the socket closes", async () => {
    const { url, token } = await startService();
    const client = newClient(url, token);
    const closed: string[] = [];
    client.on("closed", (r) => closed.push(r));
    await client.connect();
    client.close();
    client.close();
    await expect(client.request({ type: "agent.list" })).rejects.toMatchObject({ code: "disconnected" });
    await until(() => closed.length > 0);
    await new Promise((r) => setTimeout(r, 30));
    expect(closed).toHaveLength(1);
  });

  it("rejects pending requests when the socket closes", async () => {
    const url = await fakeServer(() => {});
    const client = newClient(url, "t");
    await client.connect();
    const pending = client.request({ type: "agent.list" });
    client.close();
    await expect(pending).rejects.toBeInstanceOf(ServiceRequestError);
    await expect(pending).rejects.toMatchObject({ code: "disconnected" });
  });

  it("fails fast with a wrong token", async () => {
    const { url } = await startService();
    const client = newClient(url, "token-errado");
    const error = await client.connect().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceRequestError);
    expect((error as ServiceRequestError).code).toBe("unauthorized");
    expect((error as Error).message).not.toContain("token-errado");
  });

  it("resets a cursor ahead of the service and emits resync", async () => {
    const { url, token } = await startService();
    const first = newClient(url, token);
    await first.connect();
    const agent = await first.request<AgentSummary>(create);
    await first.request({ type: "agent.send", agentId: agent.agentId, text: "oi" });
    await until(() => (first.cursors.get(agent.agentId) ?? 0) > 0);
    const lastSeq = first.cursors.get(agent.agentId)!;

    const cursors = new Map([[agent.agentId, lastSeq + 50]]);
    const ahead = newClient(url, token, cursors);
    const resynced: string[] = [];
    ahead.on("resync", (id) => resynced.push(id));
    const agents = await ahead.connect();
    expect(resynced).toEqual([agent.agentId]);
    expect(cursors.get(agent.agentId)).toBe(agents[0]!.lastSeq);
  });

  it("replays what an agent known only from the welcome emitted while the client was away", async () => {
    const { url, token } = await startService();
    // Cliente 1 cria o agente e recebe os eventos de um turno.
    const first = newClient(url, token);
    const events: EventEnvelope[] = [];
    first.on("event", (e) => events.push(e));
    await first.connect();
    const agent = await first.request<AgentSummary>(create);
    /** Um turno inteiro: termina com turn_end e depois o estado idle, e daí em diante o agente fica quieto. */
    const turn = async (text: string): Promise<number[]> => {
      const start = events.length;
      await first.request({ type: "agent.send", agentId: agent.agentId, text });
      await until(() => {
        const mine = events.slice(start);
        const end = mine.findIndex((e) => e.event.type === "turn_end");
        return end >= 0 && mine.slice(end).some((e) => e.event.type === "state" && e.event.state === "idle");
      });
      return events.slice(start).map((e) => e.seq);
    };
    await turn("oi");

    // Cliente 2, novo, com o mapa vazio: o agente ele só conhece pelo welcome, e nada chega ao vivo.
    const cursors = new Map<string, number>();
    const second = newClient(url, token, cursors);
    const live: number[] = [];
    second.on("event", (e) => live.push(e.seq));
    const welcome = await second.connect();
    const lastSeq = welcome.find((a) => a.agentId === agent.agentId)!.lastSeq;
    expect(lastSeq).toBe(events[events.length - 1]!.seq);
    expect(cursors.get(agent.agentId)).toBe(lastSeq);
    const closed = new Promise<void>((resolve) => second.on("closed", () => resolve()));
    second.close();
    await closed;
    expect(live).toEqual([]);

    // O agente emite enquanto o cliente 2 está fora.
    const missed = await turn("de novo");
    expect(missed[0]).toBe(lastSeq + 1);

    // A volta: cliente novo, o mesmo mapa. Tudo o que foi perdido chega, sem buraco e sem repetição.
    const third = newClient(url, token, cursors);
    const replayed: number[] = [];
    third.on("event", (e) => {
      if (e.agentId === agent.agentId) replayed.push(e.seq);
    });
    await third.connect();
    await until(() => replayed.length >= missed.length, 2000);
    await new Promise((r) => setTimeout(r, 30));
    expect(replayed).toEqual(missed);
    expect(cursors.get(agent.agentId)).toBe(missed[missed.length - 1]);
  });

  it("request times out", async () => {
    const url = await fakeServer(() => {});
    const client = newClient(url, "t", new Map(), 50);
    await client.connect();
    const error = await client.request({ type: "agent.list" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceRequestError);
    expect((error as ServiceRequestError).code).toBe("timeout");
  });

  it("a request can wait longer than the default timeout", async () => {
    // Responde a cada pedido depois de 150 ms; o padrão do cliente é 50 ms.
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    fakes.push(wss);
    await new Promise<void>((r) => wss.once("listening", () => r()));
    wss.on("connection", (ws: WebSocket) => {
      ws.on("message", (data) => {
        const msg = JSON.parse(String(data)) as { type: string; id?: string };
        if (msg.type === "hello") {
          ws.send(JSON.stringify({ type: "welcome", protocolVersion: PROTOCOL_VERSION, serviceVersion: "t", agents: [] }));
        } else if (msg.type === "request") {
          setTimeout(() => ws.send(JSON.stringify({ type: "response", id: msg.id, ok: true, result: { slow: true } })), 150);
        }
      });
    });
    const url = `ws://127.0.0.1:${(wss.address() as { port: number }).port}`;
    const client = newClient(url, "t", new Map(), 50);
    await client.connect();

    // Sem opção: o padrão vale.
    await expect(client.request({ type: "agent.list" })).rejects.toMatchObject({ code: "timeout" });
    // Com um prazo próprio maior: a resposta chega.
    expect(await client.request({ type: "agent.list" }, { timeoutMs: 2_000 })).toEqual({ slow: true });
    // E um prazo próprio menor que a resposta também expira.
    const short = await client.request({ type: "agent.list" }, { timeoutMs: 20 }).catch((e: unknown) => e);
    expect(short).toBeInstanceOf(ServiceRequestError);
    expect((short as ServiceRequestError).code).toBe("timeout");
  });

  it("isolates a throwing listener", async () => {
    const url = await fakeServer((send) => {
      send({ type: "event", envelope: envelope("a", 1) });
      send({ type: "event", envelope: envelope("a", 2) });
    });
    const client = newClient(url, "t");
    const seqs: number[] = [];
    client.on("event", () => { throw new Error("boom"); });
    client.on("event", (e) => seqs.push(e.seq));
    await client.connect();
    await until(() => seqs.length === 2);
    expect(seqs).toEqual([1, 2]);
  });
});
