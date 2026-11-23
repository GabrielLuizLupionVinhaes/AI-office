import { describe, expect, it } from 'vitest';

import { startMenuShortcut } from '../src/main/startMenu.js';

const base = {
  isPackaged: true, platform: 'win32' as const, smoke: false, hidden: false,
  env: { PORTABLE_EXECUTABLE_FILE: 'C:/Apps/Escritorio de IAs.exe', APPDATA: 'C:/Users/U/AppData/Roaming' },
  exists: () => false,
};

describe('startMenuShortcut', () => {
  it('asks for the shortcut of the portable exe in the user Start Menu', () => {
    const r = startMenuShortcut(base);
    expect(r).not.toBeNull();
    expect(r!.target).toBe('C:/Apps/Escritorio de IAs.exe');
    expect(r!.path.replace(/[\\/]/g, '/')).toMatch(/Start Menu\/Programs\/Escritorio de IAs\.lnk$/);
    expect(r!.path.replace(/[\\/]/g, '/').startsWith('C:/Users/U/AppData/Roaming/')).toBe(true);
  });

  it('never overwrites an existing shortcut', () => {
    expect(startMenuShortcut({ ...base, exists: () => true })).toBeNull();
  });

  it('does nothing when not packaged, not portable, in smoke, hidden, off Windows or without APPDATA', () => {
    expect(startMenuShortcut({ ...base, isPackaged: false })).toBeNull();
    expect(startMenuShortcut({ ...base, env: { APPDATA: 'C:/z' } })).toBeNull();
    expect(startMenuShortcut({ ...base, smoke: true })).toBeNull();
    expect(startMenuShortcut({ ...base, hidden: true })).toBeNull();
    expect(startMenuShortcut({ ...base, platform: 'linux' })).toBeNull();
    expect(startMenuShortcut({ ...base, env: { PORTABLE_EXECUTABLE_FILE: 'C:/a.exe' } })).toBeNull();
  });
});
