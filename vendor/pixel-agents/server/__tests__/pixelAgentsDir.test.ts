// escritorio-ia: arquivo novo — a pasta de dados do Pixel Agents vem de PIXEL_AGENTS_HOME.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pixelAgentsDir } from '../src/constants.js';
import { writeLayoutToFile } from '../src/layoutPersistence.js';

describe('pixelAgentsDir', () => {
  const original = process.env.PIXEL_AGENTS_HOME;
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-agents-home-'));
  });

  afterEach(() => {
    if (original === undefined) delete process.env.PIXEL_AGENTS_HOME;
    else process.env.PIXEL_AGENTS_HOME = original;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('uses PIXEL_AGENTS_HOME when set', () => {
    // Set after the module was imported: the folder is read when used, not at load.
    process.env.PIXEL_AGENTS_HOME = path.join(tmp, 'office');
    expect(pixelAgentsDir()).toBe(path.join(tmp, 'office'));
    process.env.PIXEL_AGENTS_HOME = path.join(tmp, 'other');
    expect(pixelAgentsDir()).toBe(path.join(tmp, 'other'));
  });

  it('falls back to ~/.pixel-agents', () => {
    delete process.env.PIXEL_AGENTS_HOME;
    expect(pixelAgentsDir()).toBe(path.join(os.homedir(), '.pixel-agents'));
  });

  it('layout persistence writes under PIXEL_AGENTS_HOME', () => {
    const officeHome = path.join(tmp, 'office');
    process.env.PIXEL_AGENTS_HOME = officeHome;
    const homeLayout = path.join(os.homedir(), '.pixel-agents', 'layout.json');
    const homeLayoutBefore = fs.existsSync(homeLayout) ? fs.readFileSync(homeLayout, 'utf-8') : null;

    writeLayoutToFile({ version: 1, marker: 'escritorio-ia' });

    const written = path.join(officeHome, 'layout.json');
    expect(fs.existsSync(written)).toBe(true);
    expect(JSON.parse(fs.readFileSync(written, 'utf-8'))).toEqual({
      version: 1,
      marker: 'escritorio-ia',
    });
    const homeLayoutAfter = fs.existsSync(homeLayout) ? fs.readFileSync(homeLayout, 'utf-8') : null;
    expect(homeLayoutAfter).toBe(homeLayoutBefore);
  });
});
