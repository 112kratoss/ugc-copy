import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

import { navigationBarButtonStyle, setNavigationBarButtonStyle, type NavigationBarModule } from '../lib/system-bars';

// expo-navigation-bar's Android module as the binary has it: one async function
// per `AsyncFunction("…")` its Kotlin declares, and nothing else. SDK 58 removed
// `setButtonStyleAsync` (the package's changelog, #44196); the call still named
// it, threw inside the root layout's effect, and the SDK 58 dev client opened on
// "undefined is not a function", while `system-bars.test.tsx`, which injects its
// own setter, stayed green. The module itself is read through a lazy
// `require('expo')` that `vi.mock` cannot reach, so the call is tested here.
const kotlin = readFileSync(
  join(
    __dirname,
    '../node_modules/expo-navigation-bar/android/src/main/java/expo/modules/navigationbar/NavigationBarModule.kt',
  ),
  'utf8',
);
const nativeFunctionNames = [...kotlin.matchAll(/AsyncFunction\("(\w+)"\)/g)].map((match) => match[1]);

const calls: Array<[string, unknown[]]> = [];

function installedModule() {
  return Object.fromEntries(
    nativeFunctionNames.map((name) => [
      name,
      async (...args: unknown[]) => {
        calls.push([name, args]);
      },
    ]),
  ) as unknown as NavigationBarModule;
}

beforeEach(() => {
  calls.length = 0;
});

describe('Android navigation bar, through the installed native module', () => {
  it('finds setStyle there, with dark meaning dark buttons over a light bar', () => {
    expect(nativeFunctionNames).toContain('setStyle');
    expect(kotlin).toMatch(/val hasLightBackground = style == "dark"/);
  });

  it('sets the buttons with the function the binary has', () => {
    const module = installedModule();
    setNavigationBarButtonStyle(module, navigationBarButtonStyle('light'));
    setNavigationBarButtonStyle(module, navigationBarButtonStyle('dark'));
    expect(calls).toEqual([
      ['setStyle', ['dark']],
      ['setStyle', ['light']],
    ]);
  });

  it('leaves the bar as it is, without throwing, when the call cannot be made', async () => {
    const older = { setButtonStyleAsync: vi.fn(async () => undefined) } as unknown as NavigationBarModule;
    expect(() => setNavigationBarButtonStyle(null, 'dark')).not.toThrow();
    expect(() => setNavigationBarButtonStyle(older, 'dark')).not.toThrow();

    const throwing = {
      setStyle: () => {
        throw new Error('bridge');
      },
    } as unknown as NavigationBarModule;
    expect(() => setNavigationBarButtonStyle(throwing, 'dark')).not.toThrow();

    // An unhandled rejection would fail the run.
    const rejecting = vi.fn(() => Promise.reject(new Error('bridge')));
    setNavigationBarButtonStyle({ setStyle: rejecting } as unknown as NavigationBarModule, 'light');
    await Promise.resolve();
    expect(rejecting).toHaveBeenCalledWith('light');
  });
});
