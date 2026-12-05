import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');
const read = (relativePath: string) => readFileSync(join(projectRoot, relativePath), 'utf8');

/**
 * expo-notifications 55 kept its delegates and its waiting responses in plain arrays on a
 * process-wide singleton, written from more than one thread whenever one app context registered
 * its modules while another tore its own down (every dev-client reload, `Updates.reloadAsync()`).
 * Store builds 0.1.9 and 0.1.10 carried our lock (`experiments/ios-notification-delegates-lock/`).
 * Expo shipped the same fix (expo/expo#49554, `NotificationDelegateRegistry` behind
 * `ExpoModulesCore`'s `Mutex`), and from SDK 58 the package carries it, so our patch is gone.
 */
describe('iOS notification delegate lock', () => {
  const managerPath =
    'node_modules/expo-notifications/ios/ExpoNotifications/Notifications/NotificationCenterManager.swift';

  it('comes from expo-notifications itself since SDK 58', () => {
    const packageJson = JSON.parse(read('package.json'));
    expect(packageJson.dependencies['expo-notifications']).toMatch(/^~58\./);
    const manager = read(managerPath);
    expect(manager).toContain('internal final class NotificationDelegateRegistry');
    expect(manager).toContain('private let state = Mutex(State())');
    expect(manager).toContain('private let registry = NotificationDelegateRegistry()');
  });

  it('is no longer patched, parked or applied by us', () => {
    const ours = (dir: string) =>
      existsSync(join(projectRoot, dir))
        ? readdirSync(join(projectRoot, dir)).filter((name) => name.startsWith('expo-notifications+'))
        : [];
    expect(ours('patches')).toEqual([]);
    expect(ours('experiments/ios-notification-delegates-lock/patches')).toEqual([]);
  });
});
