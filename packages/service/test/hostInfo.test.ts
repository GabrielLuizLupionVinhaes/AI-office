import { describe, expect, it } from 'vitest';
import { ServiceError } from '../src/errors.js';
import { createHostInfo } from '../src/hostInfo.js';
import type { SdkAdapter } from '../src/sdk.js';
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
      fake.models.map((m) => ({
        value: m.value, displayName: m.displayName, supportsAutoMode: m.supportsAutoMode === true,
        effortLevels: m.supportsEffort ? m.supportedEffortLevels : [],
      })),
    );
    expect(result.models.find((m) => m.value === 'sonnet')?.effortLevels).toEqual(['low', 'medium', 'high']);
    expect(result.models.find((m) => m.value === 'haiku')?.effortLevels).toEqual([]);
    expect(result).toMatchObject({
      hostname: 'srv', user: 'u', serviceVersion: '1.2.3', protocolVersion: 1, sdkVersion: '0.3.330',
      claudeCodeVersion: '2.5.0', subscriptionType: 'Claude Ultra',
    });
    expect(JSON.stringify(result)).not.toContain('pessoa@example.com');
  });

  it('keeps only the known effort levels, in order, and none when the model has no effort', async () => {
    const { fake, info } = setup(false);
    fake.models = [
      { value: 'a', displayName: 'A', description: 'A', supportsEffort: true, supportedEffortLevels: ['max', 'turbo', 'low'] as never },
      { value: 'b', displayName: 'B', description: 'B', supportsEffort: false, supportedEffortLevels: ['low'] },
      { value: 'c', displayName: 'C', description: 'C', supportsEffort: true },
    ];
    const result = await info();
    expect(result.models.map((m) => m.effortLevels)).toEqual([['low', 'max'], [], []]);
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

  it('a probe that never answers times out, is closed and the next call retries', async () => {
    const fake = createFakeSdk();
    let hang = true;
    const sdk: SdkAdapter = {
      ...fake.sdk,
      query: (params) => {
        const query = fake.sdk.query(params);
        if (hang) query.initializationResult = () => new Promise(() => undefined); // o CLI nunca responde
        return query;
      },
    };
    const info = createHostInfo({
      sdk, homeDir: '/home/u', isRoot: false, user: 'u', hostname: 'srv', serviceVersion: '1.2.3',
      sdkVersion: '0.3.330', claudeCodeVersion: () => null, probeTimeoutMs: 20,
    });

    const first = info();
    await expect(first).rejects.toBeInstanceOf(ServiceError);
    await expect(first).rejects.toMatchObject({
      code: 'internal', message: 'Tempo esgotado ao consultar o Claude Code no servidor.',
    });
    expect(fake.queries).toHaveLength(1);
    expect(fake.queries[0]!.calls.close).toBe(1);

    hang = false;
    expect(await info()).toMatchObject({ hostname: 'srv', subscriptionType: 'Claude Ultra' });
    expect(fake.queries).toHaveLength(2); // a sonda travada não ficou compartilhada
    expect(fake.queries[1]!.calls.close).toBe(1);
  }, 3000);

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
