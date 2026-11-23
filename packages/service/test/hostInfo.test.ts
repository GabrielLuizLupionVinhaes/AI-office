import { describe, expect, it } from 'vitest';
import { createHostInfo } from '../src/hostInfo.js';
import { createFakeSdk } from './helpers/fakeSdk.js';

function setup(isRoot: boolean, now?: () => number) {
  const fake = createFakeSdk();
  const info = createHostInfo({
    sdk: fake.sdk, homeDir: '/home/u', isRoot, user: 'u', hostname: 'srv', serviceVersion: '1.2.3',
    sdkVersion: '0.3.330', claudeCodeVersion: () => '2.5.0', now,
  });
  return { fake, info };
}

describe('createHostInfo', () => {
  it('hides bypassPermissions for root', async () => {
    const { info } = setup(true);
    const result = await info();
    expect(result.permissionModes).toEqual(['default', 'acceptEdits', 'plan', 'auto']);
    expect(result.isRoot).toBe(true);
  });

  it('hides bypassPermissions for non-root too (phase 1)', async () => {
    const { info } = setup(false);
    const result = await info();
    expect(result.permissionModes).not.toContain('bypassPermissions');
    expect(result.isRoot).toBe(false);
  });

  it('maps models and subscription', async () => {
    const { fake, info } = setup(false);
    const result = await info();
    expect(result.models).toEqual(
      fake.models.map((m) => ({ value: m.value, displayName: m.displayName, supportsAutoMode: m.supportsAutoMode === true })),
    );
    expect(result).toMatchObject({
      hostname: 'srv', user: 'u', serviceVersion: '1.2.3', protocolVersion: 1, sdkVersion: '0.3.330',
      claudeCodeVersion: '2.5.0', subscriptionType: 'Claude Ultra',
    });
    expect(JSON.stringify(result)).not.toContain('pessoa@example.com');
  });

  it('never sends a message to the probe and closes it', async () => {
    const { fake, info } = setup(false);
    await info();
    expect(fake.queries).toHaveLength(1);
    const probe = fake.queries[0]!;
    expect(probe.options.cwd).toBe('/home/u');
    expect(probe.options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
    expect(probe.options.settingSources).toEqual(['user', 'project', 'local']);
    expect(probe.calls.close).toBe(1);
    // Sem mensagem na entrada o FakeSdk não emite nem o init: o fluxo só termina porque a sonda foi fechada.
    expect(await probe.next()).toEqual({ value: undefined, done: true });
  });

  it('caches for ten minutes', async () => {
    let t = 1000;
    const { fake, info } = setup(false, () => t);
    await info();
    t += 599_999;
    await info();
    expect(fake.queries).toHaveLength(1);
    t += 2;
    await info();
    expect(fake.queries).toHaveLength(2);
  });
});
