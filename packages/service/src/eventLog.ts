import fs from 'node:fs';
import path from 'node:path';
import type { AgentEvent, EventEnvelope } from '@escritorio-ia/protocol';

export class EventLog {
  private envelopes: EventEnvelope[] = [];
  private readonly file: string;

  constructor(private readonly agentId: string, private readonly dir: string) {
    this.file = path.join(dir, 'events.jsonl');
  }

  load(): void {
    this.envelopes = [];
    if (!fs.existsSync(this.file)) return;
    for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        this.envelopes.push(JSON.parse(line) as EventEnvelope);
      } catch {
        // linha truncada ou inválida: descartada
      }
    }
  }

  get lastSeq(): number {
    return this.envelopes.length ? this.envelopes[this.envelopes.length - 1]!.seq : 0;
  }

  append(event: AgentEvent, at: number = Date.now()): EventEnvelope {
    const envelope: EventEnvelope = { agentId: this.agentId, seq: this.lastSeq + 1, at, event };
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 }); // a conversa só para o dono
    // Se o arquivo terminar sem quebra de linha (linha truncada), começa em nova linha.
    fs.appendFileSync(this.file, this.needsLeadingNewline() ? '\n' : '');
    fs.appendFileSync(this.file, JSON.stringify(envelope) + '\n');
    this.envelopes.push(envelope);
    return envelope;
  }

  since(seq: number): EventEnvelope[] {
    return this.envelopes.filter((e) => e.seq > seq);
  }

  history(beforeSeq: number | null, limit: number): { events: EventEnvelope[]; hasMore: boolean } {
    const candidates = this.envelopes.filter(
      (e) => e.event.type !== 'assistant_delta' && (beforeSeq === null || e.seq < beforeSeq),
    );
    const events = candidates.slice(Math.max(0, candidates.length - limit));
    return { events, hasMore: candidates.length > events.length };
  }

  private needsLeadingNewline(): boolean {
    try {
      const size = fs.statSync(this.file).size;
      if (size === 0) return false;
      const fd = fs.openSync(this.file, 'r');
      try {
        const buf = Buffer.alloc(1);
        fs.readSync(fd, buf, 0, 1, size - 1);
        return buf[0] !== 0x0a;
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return false;
    }
  }
}
