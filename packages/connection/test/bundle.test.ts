import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildServiceBundle } from '../src/bundle.js';

const TAR_EXE = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');

describe('buildServiceBundle', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bundle-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function fakeDist(name: string, pkg: unknown): string {
    const dist = join(dir, name);
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, 'service.mjs'), 'console.log("serviço");\n');
    writeFileSync(join(dist, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
    writeFileSync(join(dist, 'package-lock.json'), '{"lockfileVersion":3}\n');
    return dist;
  }

  it.skipIf(process.platform !== 'win32')(
    'packs service.mjs, package.json and package-lock.json and reports the version',
    () => {
      // Espaço e "ã" no caminho, como no repositório: nenhum caminho passa pelo argv do tar.exe.
      const dist = fakeDist('dist com espaço ã', { name: 'escritorio-ia-service', version: '0.1.0+abcdef12' });
      writeFileSync(join(dist, 'extra.txt'), 'fica fora do pacote');
      const outDir = join(dir, 'saída', 'pacotes');

      const bundle = buildServiceBundle({ serviceDistDir: dist, outDir });

      expect(bundle.version).toBe('0.1.0+abcdef12');
      expect(bundle.tarGzPath).toBe(join(outDir, 'escritorio-ia-service-0.1.0+abcdef12.tar.gz'));
      const archive = readFileSync(bundle.tarGzPath);
      const list = execFileSync(TAR_EXE, ['-tzf', '-'], { input: archive, encoding: 'utf8' });
      expect(list.split(/\r?\n/).filter((line) => line !== '').sort()).toEqual([
        'package-lock.json', 'package.json', 'service.mjs',
      ]);
      const mjs = execFileSync(TAR_EXE, ['-xOzf', '-', 'service.mjs'], { input: archive, encoding: 'utf8' });
      expect(mjs).toBe('console.log("serviço");\n');
    },
  );

  it('refuses a dist without the three files or without a version', () => {
    const outDir = join(dir, 'out');
    const dist = fakeDist('dist', { name: 'escritorio-ia-service' });
    const build = () => buildServiceBundle({ serviceDistDir: dist, outDir, tarExe: join(dir, 'nao-existe.exe') });

    rmSync(join(dist, 'package-lock.json'));
    expect(build).toThrow(/package-lock\.json/);
    writeFileSync(join(dist, 'package-lock.json'), '{}');
    expect(build).toThrow(/versão/i);
    for (const version of ['', 42, '1.0 beta', '../../x/y']) {
      writeFileSync(join(dist, 'package.json'), JSON.stringify({ version }));
      expect(build).toThrow(/versão/i);
    }
    writeFileSync(join(dist, 'package.json'), 'não é json');
    expect(build).toThrow(/package\.json/);
    expect(existsSync(outDir)).toBe(false);
  });
});
