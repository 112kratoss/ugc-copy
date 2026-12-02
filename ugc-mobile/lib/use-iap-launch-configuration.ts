import { useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';

import { configureIapForUser } from './iap';
import { IAP_LAUNCH_CONFIGURE_DELAY_MS, createIapLaunchConfigurator } from './iap-launch-configuration';

/**
 * Sets RevenueCat up for the current identity once the shell is ready and the launch has settled,
 * and again whenever the identity changes (`iap-launch-configuration.ts`). Mounted once, from the
 * root layout.
 */
export function useIapLaunchConfiguration(identityUserId: string | null, shellReady: boolean) {
  const [due, setDue] = useState(false);
  const configurator = useMemo(
    () => createIapLaunchConfigurator({ configure: configureIapForUser, os: Platform.OS }),
    [],
  );

  useEffect(() => {
    if (!shellReady || due) return;
    // React Native 0.87 removed InteractionManager; an idle callback is its replacement and runs
    // once the work queued behind the launch has gone through.
    let idle: number | null = null;
    const timer = setTimeout(() => {
      const whenIdle = globalThis.requestIdleCallback;
      if (typeof whenIdle !== 'function') {
        setDue(true);
        return;
      }
      try {
        idle = whenIdle(() => setDue(true));
      } catch {
        // The legacy runtime scheduler has no idle tasks.
        setDue(true);
      }
    }, IAP_LAUNCH_CONFIGURE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      if (idle !== null) globalThis.cancelIdleCallback?.(idle);
    };
  }, [due, shellReady]);

  useEffect(() => {
    if (due) void configurator.sync(identityUserId);
  }, [configurator, due, identityUserId]);
}
