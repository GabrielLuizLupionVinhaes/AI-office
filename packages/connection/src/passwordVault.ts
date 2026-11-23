import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname } from 'node:path';

/** Cifra injetada (no app: safeStorage do Electron). */
export interface Cipher {
  isAvailable(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

/** Cofre de senhas por host: memória por padrão; "lembrar" grava cifrado em disco. */
export class PasswordVault {
  private readonly file: string;
  private readonly cipher: Cipher;
  private readonly memory = new Map<string, string>();

  constructor(deps: { file: string; cipher: Cipher }) {
    this.file = deps.file;
    this.cipher = deps.cipher;
  }

  get(host: string): string | null {
    const cached = this.memory.get(host);
    if (cached !== undefined) return cached;
    const entries = this.readEntries();
    const stored = entries.get(host);
    if (stored === undefined) return null;
    if (!this.cipher.isAvailable()) return null;
    try {
      const plain = this.cipher.decrypt(Buffer.from(stored, 'base64'));
      this.memory.set(host, plain);
      return plain;
    } catch {
      // Entrada ilegível: descarta; o usuário será perguntado de novo.
      this.removeEntry(host);
      return null;
    }
  }

  set(host: string, password: string, opts: { remember: boolean }): void {
    this.memory.set(host, password);
    if (opts.remember && this.cipher.isAvailable()) {
      const entries = this.readEntries();
      entries.set(host, this.cipher.encrypt(password).toString('base64'));
      this.writeEntries(entries);
    } else {
      this.removeEntry(host);
    }
  }

  isRemembered(host: string): boolean {
    return this.readEntries().has(host);
  }

  invalidate(host: string): void {
    this.memory.delete(host);
    this.removeEntry(host);
  }

  private removeEntry(host: string): void {
    const entries = this.readEntries();
    if (entries.delete(host)) this.writeEntries(entries);
  }

  private readEntries(): Map<string, string> {
    const entries = new Map<string, string>();
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      return entries;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return entries;
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') entries.set(key, value);
    }
    return entries;
  }

  private writeEntries(entries: Map<string, string>): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(entries), null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
