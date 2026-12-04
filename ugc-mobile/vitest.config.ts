import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
      // expo-haptics imports expo-modules-core from a nested path vitest cannot
      // resolve; haptics are fire-and-forget, so a no-op double is faithful.
      'expo-haptics': path.resolve(__dirname, '__tests__/mocks/expo-haptics.ts'),
      // expo-image has the same expo-modules-core import, and since the shared
      // avatar in components/ui.tsx renders through it, every suite that touches
      // a UI primitive loads it. The double is a host element with props intact.
      'expo-image': path.resolve(__dirname, '__tests__/mocks/expo-image.tsx'),
      // react-native-reanimated re-exports react-native/index.js, whose Flow
      // syntax vitest cannot parse. The double resolves animated styles once at
      // render time so layout intent stays assertable without a UI thread.
      'react-native-reanimated': path.resolve(__dirname, '__tests__/mocks/react-native-reanimated.ts'),
      // react-native-svg's entry re-exports react-native, same Flow problem.
      // Aliasing it lets a test render a real lucide icon and read the stroke
      // width the component actually resolved.
      'react-native-svg': path.resolve(__dirname, '__tests__/mocks/react-native-svg.ts'),
      // react-native-gesture-handler's entry imports react-native too. Suites
      // reach only its scroll view (the rows on a pager page; no suite draws the
      // root layout's GestureHandlerRootView), so the double is React Native's.
      'react-native-gesture-handler': path.resolve(__dirname, '__tests__/mocks/react-native-gesture-handler.ts'),
      // @react-navigation/native's module build imports its own files without
      // extensions, which vitest cannot resolve. The double is a screen always in
      // focus; a suite that moves focus mocks the module itself.
      '@react-navigation/native': path.resolve(__dirname, '__tests__/mocks/react-navigation-native.ts'),
    },
  },
  test: {
    include: ['__tests__/**/*.test.{ts,tsx}', '__tests__/**/*.spec.{ts,tsx}'],
    // Node's own loader would resolve lucide's CommonJS build and pull in
    // react-native before the alias above can apply. Transforming it here keeps
    // the icon components real while their svg backend stays a double.
    server: { deps: { inline: ['lucide-react-native'] } },
  },
});
