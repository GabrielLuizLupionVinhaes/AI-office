import type { ClientRequest, HostInfo } from '@escritorio-ia/protocol';
import type { AgentManager } from './agentManager.js';
import { ServiceError } from './errors.js';
import { listDirs } from './fsBrowse.js';
import type { SdkAdapter } from './sdk.js';
import { listOldSessions } from './sessions.js';

export type Dispatch = (request: ClientRequest) => Promise<unknown>;

export function createDispatcher(deps: { manager: AgentManager; sdk: SdkAdapter; hostInfo: () => Promise<HostInfo> }): Dispatch {
  const { manager, sdk, hostInfo } = deps;
  return async (request) => {
    switch (request.type) {
      case 'host.info':
        return hostInfo();
      case 'fs.listDirs':
        return listDirs(request.path);
      case 'sessions.list':
        return listOldSessions(sdk, request.dir, request.offset, request.limit);
      case 'agent.list':
        return { agents: manager.list() };
      case 'agent.create':
        return { agent: await manager.create(request) };
      case 'agent.send':
        manager.get(request.agentId).send(request.text);
        return {};
      case 'agent.interrupt':
        await manager.get(request.agentId).interrupt();
        return {};
      case 'agent.setModel':
        await manager.get(request.agentId).setModel(request.model);
        return {};
      case 'agent.setMode':
        await manager.get(request.agentId).setMode(request.mode);
        return {};
      case 'agent.respond': {
        const result = manager.get(request.agentId).respond(request.requestId, request.decision);
        if (!result.ok) throw new ServiceError('bad_request', `Resposta recusada: ${result.error}.`);
        return {};
      }
      case 'agent.history':
        return manager.history(request.agentId, request.beforeSeq, request.limit);
      case 'agent.close':
        await manager.close(request.agentId);
        return {};
    }
  };
}
