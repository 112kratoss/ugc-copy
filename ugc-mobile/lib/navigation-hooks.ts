/**
 * The navigation hooks and themes screens use, all from Expo Router.
 *
 * Since SDK 58 Expo Router ships its own fork of React Navigation, and its navigators provide that
 * fork's contexts. A hook imported from `@react-navigation/native` reads the other package's
 * context, finds no navigator there and throws ("Couldn't find a navigation object"). Screens import
 * these from here, and `__tests__/navigation-imports.test.ts` fails any import of
 * `@react-navigation/*` in `app/`, `components/` or `lib/`.
 */
export {
  DarkTheme,
  DefaultTheme,
  ThemeProvider,
  useFocusEffect,
  useIsFocused,
  useNavigation,
  usePreventRemove,
  useRoute,
  useScrollToTop,
} from 'expo-router';
