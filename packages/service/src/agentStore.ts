import fs from 'node:fs';
import path from 'node:path';
import type { AgentRecord } from './agent.js';

/** O registro persistido dos agentes (`agents.json`). */
export class AgentStore {
  constructor(private readonly file: string) {}

  load(): AgentRecord[] {
    if (!fs.existsSync(this.file)) return [];
    return JSON.parse(fs.readFileSync(this.file, 'utf8')) as AgentRecord[];
  }

  save(records: AgentRecord[]): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(records, null, 2));
    fs.renameSync(tmp, this.file);
  }
}
