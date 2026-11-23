import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listDirs, parentPath } from '../src/fsBrowse.js';

describe('fsBrowse', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-fs-'));
    fs.mkdirSync(path.join(root, 'b'));
    fs.mkdirSync(path.join(root, 'a'));
    fs.mkdirSync(path.join(root, '.oculta'));
    fs.writeFileSync(path.join(root, 'arquivo.txt'), 'x');
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('lists only visible directories sorted', async () => {
    const listing = await listDirs(root);
    expect(listing).toEqual({
      path: root,
      parent: path.dirname(root),
      dirs: [{ name: 'a', path: path.join(root, 'a') }, { name: 'b', path: path.join(root, 'b') }],
    });
  });

  it('rejects a relative path', async () => {
    await expect(listDirs('relativo/pasta')).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('reports not_found for a missing path', async () => {
    await expect(listDirs(path.join(root, 'nao-existe'))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('reports not_found when the path is a file', async () => {
    await expect(listDirs(path.join(root, 'arquivo.txt'))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('caps the listing at 500 directories', async () => {
    for (let i = 0; i < 510; i++) fs.mkdirSync(path.join(root, `d${String(i).padStart(3, '0')}`));
    expect((await listDirs(root)).dirs).toHaveLength(500);
  });

  // O pai de "/" depende do layout de drives no Windows; o cálculo é testado com caminhos POSIX.
  it('parent of / is null', () => {
    expect(parentPath('/', path.posix)).toBeNull();
    expect(parentPath('/home/user', path.posix)).toBe('/home');
  });
});
