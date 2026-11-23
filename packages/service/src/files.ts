import fs from 'node:fs';
import path from 'node:path';

/** Grava o JSON num arquivo temporário vizinho (modo restrito) e o renomeia sobre o destino. */
export function writeJsonAtomic(file: string, data: unknown, mode = 0o600): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), { mode });
    fs.chmodSync(tmp, mode); // o modo de writeFileSync sofre a umask
    fs.renameSync(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}
