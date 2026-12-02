const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

// React Native's own fetch stays the global `fetch` (owner, 2026-12-02: one
// change fewer in the SDK 58 build). Since SDK 56 Expo installs expo/fetch in
// its place unless EXPO_PUBLIC_USE_RN_FETCH is '1' or 'true'
// (expo/src/winter/runtime.native.ts), and babel-preset-expo inlines that one
// variable into node_modules from the environment of the process transforming
// them (expo/expo#46982). Set here, before Metro starts its workers, it is the
// same in every bundle Metro makes - a dev client's, the one embedded in a
// store build, an update's export - with no .env file, whatever the shell
// says. Metro keys its transform cache without environment values, so the
// choice joins the key below. Taking expo/fetch later is a JavaScript-only
// change to this value; __tests__/react-native-fetch.test.ts guards it.
const USE_RN_FETCH = '1';
process.env.EXPO_PUBLIC_USE_RN_FETCH = USE_RN_FETCH;

const config = getDefaultConfig(__dirname);
config.cacheVersion = `${config.cacheVersion}+rn-fetch-${USE_RN_FETCH}`;

// Evaluate a module the first time one of its bindings is used, not the moment
// the file importing it loads. Expo ships this off; React Native's own template
// ships it on. Launch then runs only what the first screen touches, rather than
// every module reachable from an import statement. Side-effect imports
// (`import 'x'`) are never deferred.
//
// The root layout keeps eager requires: it renders on every launch, so nothing
// is saved there, and it is what loads lib/notifications, whose module scope
// installs the foreground notification handler. Deferring that to the first
// effect would open a window at startup where an arriving push uses the default
// handler.
const eagerRequireModules = { [path.join(__dirname, 'app', '_layout.tsx')]: true };
const expoGetTransformOptions = config.transformer.getTransformOptions;
config.transformer.getTransformOptions = async (...args) => {
  const options = await expoGetTransformOptions(...args);
  return {
    ...options,
    transform: { ...options.transform, inlineRequires: { blockList: eagerRequireModules } },
  };
};

// bundler/lucide-direct-imports.js imports each icon from dist/esm, a path the
// package's "exports" map does not list. Metro would still find it through its
// file-based fallback, but would log a warning for every icon on every bundle.
const LUCIDE_ESM_PREFIX = 'lucide-react-native/dist/esm/';
const lucideEsmRoot = path.resolve(path.dirname(require.resolve('lucide-react-native')), '..', 'esm');

// react-native-purchases requires its browser implementation unconditionally,
// though only Expo Go, web, and the Rork sandbox ever select it. Native bundles
// get a stand-in instead; see bundler/revenuecat-browser-stub.js.
const PURCHASES_ENTRY = path.join('react-native-purchases', 'dist', 'purchases.js');
const purchasesBrowserStub = path.join(__dirname, 'bundler', 'revenuecat-browser-stub.js');

// Every Expo Router layout loads the NativeTabs trigger (withLayoutContext checks
// each child against it). On Android the trigger's icon options load the
// Material icon converter, which imports expo-symbols, and that requires all
// seven weights of the Material Symbols font: about 3 MB of every Play download
// of 0.1.6. Since Expo Router 58 expo-symbols is an optional peer, required
// inside a try, and nothing here installs it, so none of it is bundled today;
// this keeps it so should anything install it. The app has no NativeTabs, so
// Android gets the converter Expo ships for the other platforms, which draws no
// icon.
const OPTIONS_ICON_CONVERTER = path.join('expo-router', 'build', 'native-tabs', 'utils', 'optionsIconConverter.android.js');

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith(LUCIDE_ESM_PREFIX)) {
    return {
      type: 'sourceFile',
      filePath: path.join(lucideEsmRoot, moduleName.slice(LUCIDE_ESM_PREFIX.length)),
    };
  }
  if (
    platform !== 'web'
    && moduleName === './browser/nativeModule'
    && context.originModulePath.endsWith(PURCHASES_ENTRY)
  ) {
    return { type: 'sourceFile', filePath: purchasesBrowserStub };
  }
  if (
    platform === 'android'
    && moduleName === './materialIconConverter'
    && context.originModulePath.endsWith(OPTIONS_ICON_CONVERTER)
  ) {
    return {
      type: 'sourceFile',
      filePath: path.join(path.dirname(context.originModulePath), 'materialIconConverter.js'),
    };
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
