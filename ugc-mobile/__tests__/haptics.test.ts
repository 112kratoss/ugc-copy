import { readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ OS: 'ios', Version: '26.0' as string | number }));
vi.mock('react-native', () => ({ Platform: platform }));

// Spread the shared double (vitest.config.ts aliases expo-haptics to it) so
// the enums stay the double's and only the calls become observable.
const calls = vi.hoisted(() => ({
  selectionAsync: vi.fn(async () => {}),
  impactAsync: vi.fn(async (_style: string) => {}),
  notificationAsync: vi.fn(async (_type: string) => {}),
  performAndroidHapticsAsync: vi.fn(async (_type: string) => {}),
}));
vi.mock('expo-haptics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mocks/expo-haptics')>()),
  ...calls,
}));

import { ANDROID_EFFECTS, haptic, type HapticKind } from '@/lib/haptics';
import { AndroidHaptics as doubleAndroidHaptics } from './mocks/expo-haptics';

const KINDS: HapticKind[] = ['select', 'light', 'soft', 'medium', 'success', 'error'];
const packageRoot = path.resolve(__dirname, '../node_modules/expo-haptics');

function setPlatform(os: string, version: string | number) {
  platform.OS = os;
  platform.Version = version;
}

function playEveryKind() {
  KINDS.forEach((kind) => haptic[kind]());
  return calls.performAndroidHapticsAsync.mock.calls.map(([type]) => type);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('haptic vocabulary on iOS', () => {
  it('plays each word through the UIKit generator it always did', () => {
    setPlatform('ios', '26.0');
    expect(playEveryKind()).toEqual([]);
    expect(calls.selectionAsync).toHaveBeenCalledTimes(1);
    expect(calls.impactAsync.mock.calls).toEqual([['light'], ['soft'], ['medium']]);
    expect(calls.notificationAsync.mock.calls).toEqual([['success'], ['error']]);
  });
});

describe('haptic vocabulary on Android', () => {
  it('routes through the OS haptic constants, never the vibrator waveforms', () => {
    // Order follows KINDS: select, light, soft, medium, success, error.
    setPlatform('android', 35);
    expect(playEveryKind()).toEqual([
      'segment-tick',
      'context-click',
      'clock-tick',
      'confirm',
      'confirm',
      'reject',
    ]);
    expect(calls.selectionAsync).not.toHaveBeenCalled();
    expect(calls.impactAsync).not.toHaveBeenCalled();
    expect(calls.notificationAsync).not.toHaveBeenCalled();
  });

  it('falls back below Android 14 only for the constant that arrived there', () => {
    setPlatform('android', 33);
    expect(playEveryKind()).toEqual([
      'context-click',
      'context-click',
      'clock-tick',
      'confirm',
      'confirm',
      'reject',
    ]);
  });

  it('falls back below Android 11 for confirm and reject', () => {
    setPlatform('android', 29);
    expect(playEveryKind()).toEqual([
      'context-click',
      'context-click',
      'clock-tick',
      'virtual-key',
      'virtual-key',
      'long-press',
    ]);
  });

  it('stays silent, not thrown, when the phone rejects a constant', async () => {
    setPlatform('android', 35);
    calls.performAndroidHapticsAsync.mockRejectedValueOnce(new Error('HapticsNotSupportedException'));
    expect(() => haptic.error()).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('gates nothing without a fallback the module resolves on every API level', () => {
    // expo-haptics (58) names the API level each constant arrived with
    // (`addedInSdk`) and rejects one asked for below it. Anything ungated, and
    // every fallback, must be on every API level: a miss is a silent no-op on
    // exactly the phones that need the fallback. A gated effect is asked for
    // only from the level the module accepts it at.
    const kotlin = readFileSync(
      path.join(packageRoot, 'android/src/main/java/expo/modules/haptics/arguments/HapticsTypes.kt'),
      'utf8'
    );
    const table = kotlin.slice(kotlin.indexOf('private val addedInSdk'));
    const levels: Record<string, number> = { BASE: 1, O_MR1: 27, R: 30, UPSIDE_DOWN_CAKE: 34 };
    const addedIn = new Map<string, number>();
    for (const [, names, code] of table.matchAll(/([A-Z_, ]+?) ->\s+Build\.VERSION_CODES\.(\w+)/g)) {
      expect(levels, `an API level the test does not know: ${code}`).toHaveProperty(code);
      for (const name of names.split(',')) addedIn.set(name.trim(), levels[code]);
    }
    expect([...addedIn].filter(([, level]) => level === 1).map(([name]) => name)).toEqual(
      ['CLOCK_TICK', 'CONTEXT_CLICK', 'KEYBOARD_TAP', 'LONG_PRESS', 'VIRTUAL_KEY']
    );

    for (const kind of KINDS) {
      const pick = ANDROID_EFFECTS[kind];
      const mustResolveEverywhere = 'since' in pick ? pick.fallback : pick.effect;
      expect(addedIn.get(mustResolveEverywhere.toUpperCase()), `${kind} → ${mustResolveEverywhere}`).toBe(1);
      if ('since' in pick) {
        expect(addedIn.get(pick.effect.toUpperCase()), `${kind} → ${pick.effect}`).toBeLessThanOrEqual(pick.since);
      }
    }
  });

  it('keeps the test double in step with the real AndroidHaptics enum', () => {
    const types = readFileSync(path.join(packageRoot, 'src/Haptics.types.ts'), 'utf8');
    const enumBody = types.slice(types.indexOf('export enum AndroidHaptics'));
    const real = Object.fromEntries(
      Array.from(enumBody.matchAll(/^\s+([A-Za-z_]+) = '([a-z-]+)',/gm), (match) => [match[1], match[2]])
    );
    expect(doubleAndroidHaptics).toEqual(real);
  });
});
