import { mkdtempSync, readFileSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PasswordVault, type Cipher } from '../src/passwordVault.js';

function fakeCipher(available = true): Cipher {
  return {
    isAvailable: () => available,
    encrypt: (plain) => Buffer.from(plain, 'utf8').reverse(),
    decrypt: (data) => Buffer.from(data).reverse().toString('utf8'),
  };
}

describe('PasswordVault', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'vault-'));
    file = join(dir, 'sub', 'passwords.json');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('keeps passwords in memory by default and never writes them', () => {
    const vault = new PasswordVault({ file, cipher: fakeCipher() });
    vault.set('vps', 'segredo', { remember: false });
    expect(vault.get('vps')).toBe('segredo');
    expect(vault.isRemembered('vps')).toBe(false);
    expect(existsSync(file)).toBe(false);
    expect(new PasswordVault({ file, cipher: fakeCipher() }).get('vps')).toBeNull();
  });

  it('remembers through the cipher, never in plain text', () => {
    const vault = new PasswordVault({ file, cipher: fakeCipher() });
    vault.set('vps', 'segredo', { remember: true });
    expect(vault.isRemembered('vps')).toBe(true);
    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain('segredo');
    expect(JSON.parse(raw).vps).toBe(Buffer.from('segredo').reverse().toString('base64'));
  });

  it('get decrypts a remembered password', () => {
    new PasswordVault({ file, cipher: fakeCipher() }).set('vps', 'segredo', { remember: true });
    const second = new PasswordVault({ file, cipher: fakeCipher() });
    expect(second.get('vps')).toBe('segredo');
    expect(second.get('outro')).toBeNull();
  });

  it('invalidate removes memory and file entries', () => {
    const vault = new PasswordVault({ file, cipher: fakeCipher() });
    vault.set('vps', 'segredo', { remember: true });
    vault.invalidate('vps');
    expect(vault.get('vps')).toBeNull();
    expect(vault.isRemembered('vps')).toBe(false);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({});
  });

  it('ignores remember when the cipher is unavailable', () => {
    const vault = new PasswordVault({ file, cipher: fakeCipher(false) });
    vault.set('vps', 'segredo', { remember: true });
    expect(vault.get('vps')).toBe('segredo');
    expect(vault.isRemembered('vps')).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  it('replacing a remembered password without remember removes the old entry', () => {
    const vault = new PasswordVault({ file, cipher: fakeCipher() });
    vault.set('vps', 'antiga', { remember: true });
    vault.set('vps', 'nova', { remember: false });
    expect(vault.isRemembered('vps')).toBe(false);
    expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('vps');
    expect(vault.get('vps')).toBe('nova');
  });

  it('drops an entry that cannot be decrypted and tolerates a corrupt file', () => {
    const broken: Cipher = { ...fakeCipher(), decrypt: () => { throw new Error('x'); } };
    new PasswordVault({ file, cipher: fakeCipher() }).set('vps', 'segredo', { remember: true });
    const vault = new PasswordVault({ file, cipher: broken });
    expect(vault.get('vps')).toBeNull();
    expect(vault.isRemembered('vps')).toBe(false);
    writeFileSync(file, 'não é json');
    expect(new PasswordVault({ file, cipher: fakeCipher() }).get('vps')).toBeNull();
  });
});
