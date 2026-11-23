import type { ClientRequest, HostInfo, RequestResultMap } from '@escritorio-ia/protocol';
import type { AgentManager } from './agentManager.js';
import { ServiceError } from './errors.js';
import { listDirs } from './fsBrowse.js';
import type { SdkAdapter } from './sdk.js';
import { listOldSessions } from './sessions.js';

export type Dispatch = (request: ClientRequest) => Promise<unknown>;

type Handlers = {
  [K in ClientRequest['type']]: (request: Extract<ClientRequest, { type: K }>) => Promise<RequestResultMap[K]>;
};

export function createDispatcher(deps: { manager: AgentManager; sdk: SdkAdapter; hostInfo: () => Promise<HostInfo> }): Dispatch {
  const { manager, sdk, hostInfo } = deps;
  const handlers: Handlers = {
    'host.info': () => hostInfo(),
    'fs.listDirs': (r) => listDirs(r.path),
    'sessions.list': (r) => listOldSessions(sdk, r.dir, r.offset, r.limit),
    'agent.list': async () => manager.list(),
    'agent.create': (r) => manager.create(r),
    'agent.send': async (r) => {
      manager.get(r.agentId).send(r.text);
      return {};
    },
    'agent.interrupt': async (r) => {
      await manager.get(r.agentId).interrupt();
      return {};
    },
    'agent.setModel': async (r) => {
      await manager.get(r.agentId).setModel(r.model);
      return {};
    },
    'agent.setMode': async (r) => {
      await manager.get(r.agentId).setMode(r.mode);
      return {};
    },
    'agent.setEffort': async (r) => {
      await manager.get(r.agentId).setEffort(r.effort);
      return {};
    },
    'agent.rename': async (r) => {
      manager.get(r.agentId).rename(r.name);
      return {};
    },
    'agent.respond': async (r) => {
      const result = manager.get(r.agentId).respond(r.requestId, r.decision);
      if (!result.ok) throw new ServiceError('bad_request', `Resposta recusada: ${result.error}.`);
      return {};
    },
    'agent.history': async (r) => manager.history(r.agentId, r.beforeSeq, r.limit),
    'agent.close': async (r) => {
      await manager.close(r.agentId);
      return {};
    },
  };
  // O TypeScript não correlaciona o tipo da requisição com o do handler; a tabela acima já garante cada par.
  return (request) => (handlers[request.type] as (r: ClientRequest) => Promise<unknown>)(request);
}
