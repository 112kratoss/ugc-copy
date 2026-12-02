import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const mobileRoot = path.resolve(__dirname, '..', '..');
const requireFromMobile = createRequire(path.join(mobileRoot, 'package.json'));
// The plugin's readers by file: the package's "exports" map lists only its entry points.
const pluginBuild = path.join(mobileRoot, 'node_modules', 'expo-splash-screen', 'plugin', 'build');

type SplashTheme = { image?: string; backgroundColor?: string };

export type NativeSplash = SplashTheme & {
  imageWidth: number;
  resizeMode: string;
  enableFullScreenImage_legacy?: boolean;
  dark: SplashTheme;
};

/**
 * The props app.json gives the expo-splash-screen config plugin. Since SDK 58
 * they are the only place a native splash is set: Expo's config schema refuses
 * `ios.splash` and `android.splash` (Expo Doctor fails on them) and prebuild
 * draws nothing from them, so a splash left there comes out white and empty.
 */
export function splashPluginProps(): Record<string, unknown> | undefined {
  const appJson = JSON.parse(readFileSync(path.join(mobileRoot, 'app.json'), 'utf8')).expo;
  const entry = (appJson.plugins as unknown[]).find(
    (plugin): plugin is [string, Record<string, unknown>] =>
      Array.isArray(plugin) && plugin[0] === 'expo-splash-screen',
  );
  return entry?.[1];
}

/** What prebuild draws a platform's native splash from: the installed plugin's own reader over those props. */
export function nativeSplash(platform: 'ios' | 'android'): NativeSplash {
  const props = splashPluginProps() ?? {};
  if (platform === 'ios') {
    return requireFromMobile(path.join(pluginBuild, 'getIosSplashConfig.js')).getIosSplashConfig(props);
  }
  return requireFromMobile(path.join(pluginBuild, 'getAndroidSplashConfig.js')).getAndroidSplashConfig(props);
}
