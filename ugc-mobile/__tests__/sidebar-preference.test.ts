import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({
  getItem: vi.fn(async (_key: string): Promise<string | null> => null),
  setItem: vi.fn(async (_key: string, _value: string) => undefined),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => storage.getItem(key),
    setItem: (key: string, value: string) => storage.setItem(key, value),
  },
}));

import {
  SIDEBAR_PREFERENCE_STORAGE_KEY,
  hydrateSidebarPreference,
  isSidebarFolded,
  resetSidebarPreferenceForTests,
  setSidebarFolded,
  subscribeSidebarPreference,
} from '../lib/sidebar-preference';

/**
 * Whether the person folded the sidebar to the icon rail: kept on the device,
 * as the web keeps its "Hide sidebar", and read before the first frame so the
 * shell does not jump at launch.
 */
describe('the sidebar preference', () => {
  beforeEach(() => {
    storage.getItem.mockReset().mockImplementation(async () => null);
    storage.setItem.mockReset().mockImplementation(async () => undefined);
    resetSidebarPreferenceForTests();
  });

  it('is open until the stored choice says otherwise', async () => {
    expect(isSidebarFolded()).toBe(false);
    await hydrateSidebarPreference();
    expect(isSidebarFolded()).toBe(false);
    expect(storage.getItem).toHaveBeenCalledWith(SIDEBAR_PREFERENCE_STORAGE_KEY);
  });

  it('restores a folded sidebar, and reads only what it wrote', async () => {
    storage.getItem.mockImplementation(async () => 'folded');
    await hydrateSidebarPreference();
    expect(isSidebarFolded()).toBe(true);

    for (const stored of ['open', 'true', '', 'FOLDED', null]) {
      resetSidebarPreferenceForTests();
      storage.getItem.mockImplementation(async () => stored);
      await hydrateSidebarPreference();
      expect(isSidebarFolded()).toBe(false);
    }
  });

  it('reads the device once, however often it is asked', async () => {
    await Promise.all([hydrateSidebarPreference(), hydrateSidebarPreference()]);
    await hydrateSidebarPreference();
    expect(storage.getItem).toHaveBeenCalledTimes(1);
  });

  it('keeps the sidebar open when the device cannot be read, and still lets the app start', async () => {
    storage.getItem.mockImplementation(async () => {
      throw new Error('storage unavailable');
    });
    await expect(hydrateSidebarPreference()).resolves.toBeUndefined();
    expect(isSidebarFolded()).toBe(false);
  });

  it('keeps a choice on the device and tells every reader at once', async () => {
    await hydrateSidebarPreference();
    const listener = vi.fn();
    const stop = subscribeSidebarPreference(listener);
    setSidebarFolded(true);
    expect(isSidebarFolded()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(storage.setItem).toHaveBeenLastCalledWith(SIDEBAR_PREFERENCE_STORAGE_KEY, 'folded');
    setSidebarFolded(false);
    expect(storage.setItem).toHaveBeenLastCalledWith(SIDEBAR_PREFERENCE_STORAGE_KEY, 'open');
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    setSidebarFolded(true);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('writes nothing and tells no one when the choice does not change', async () => {
    await hydrateSidebarPreference();
    const listener = vi.fn();
    subscribeSidebarPreference(listener);
    setSidebarFolded(false);
    expect(listener).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('lets a choice made while the device is still being read stand over what it held', async () => {
    let release!: (value: string | null) => void;
    storage.getItem.mockImplementation(() => new Promise((resolve) => {
      release = resolve;
    }));
    const hydration = hydrateSidebarPreference();
    setSidebarFolded(true);
    release('open');
    await hydration;
    expect(isSidebarFolded()).toBe(true);
  });

  it('keeps the choice for the session when the device cannot be written', async () => {
    storage.setItem.mockImplementation(async () => {
      throw new Error('disk full');
    });
    await hydrateSidebarPreference();
    setSidebarFolded(true);
    await Promise.resolve();
    expect(isSidebarFolded()).toBe(true);
  });

  it('is read at launch beside the Appearance choice, and the launch splash waits for it', () => {
    const layout = readFileSync(join(__dirname, '..', 'app', '_layout.tsx'), 'utf8');
    // At module scope, as the app loads, not when a screen first asks.
    expect(layout).toMatch(/^const sidebarHydration = hydrateSidebarPreference\(\);$/m);
    expect(layout).toContain('Promise.all([appearanceHydration, sidebarHydration])');
    expect(layout).toMatch(/const shellReady = storedChoicesReady && /);
  });
});
