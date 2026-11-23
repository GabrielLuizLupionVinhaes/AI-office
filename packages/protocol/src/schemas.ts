import { z } from 'zod';
import { AGENT_NAME_MAX, EFFORT_LEVELS, PERMISSION_MODES } from './types.js';
import type { ClientMessage } from './types.js';

const str = z.string().min(1);
const permissionMode = z.enum(PERMISSION_MODES);
const effort = z.enum(EFFORT_LEVELS).nullable();
// eslint-disable-next-line no-control-regex
const agentName = z.string().trim().min(1).max(AGENT_NAME_MAX).refine((s) => !/[\u0000-\u001f\u007f]/.test(s), {
  message: 'sem caracteres de controle',
});

const decision = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('allow'), scope: z.enum(['once', 'session', 'project']) }),
  z.object({ kind: z.literal('deny'), message: z.string() }),
  z.object({ kind: z.literal('answer'), answers: z.record(z.string(), z.string()) }),
  z.object({ kind: z.literal('approve_plan'), mode: z.enum(['default', 'acceptEdits']) }),
  z.object({ kind: z.literal('reject_plan'), message: z.string() }),
]);

const clientRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('host.info') }),
  z.object({ type: z.literal('fs.listDirs'), path: str }),
  z.object({
    type: z.literal('sessions.list'),
    dir: str,
    offset: z.number().int().min(0),
    limit: z.number().int().min(1).max(100),
  }),
  z.object({ type: z.literal('agent.list') }),
  z.object({
    type: z.literal('agent.create'),
    name: str,
    cwd: str,
    model: str,
    permissionMode,
    effort: effort.optional(),
    resume: z.object({ sessionId: str, fork: z.boolean() }).optional(),
  }),
  z.object({ type: z.literal('agent.send'), agentId: str, text: str }),
  z.object({ type: z.literal('agent.interrupt'), agentId: str }),
  z.object({ type: z.literal('agent.setModel'), agentId: str, model: str }),
  z.object({ type: z.literal('agent.setMode'), agentId: str, mode: permissionMode }),
  z.object({ type: z.literal('agent.setEffort'), agentId: str, effort }),
  z.object({ type: z.literal('agent.rename'), agentId: str, name: agentName }),
  z.object({ type: z.literal('agent.respond'), agentId: str, requestId: str, decision }),
  z.object({
    type: z.literal('agent.history'),
    agentId: str,
    beforeSeq: z.number().int().min(0).nullable(),
    limit: z.number().int().min(1).max(500),
  }),
  z.object({ type: z.literal('agent.close'), agentId: str }),
]);

const clientMessage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    token: str,
    protocolVersion: z.number().int(),
    cursors: z.record(z.string(), z.number().int().min(0)),
  }),
  z.object({ type: z.literal('request'), id: str, request: clientRequest }),
]);

export function parseClientMessage(raw: unknown): { ok: true; value: ClientMessage } | { ok: false; error: string } {
  const r = clientMessage.safeParse(raw);
  if (r.success) return { ok: true, value: r.data as ClientMessage };
  return { ok: false, error: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') };
}
