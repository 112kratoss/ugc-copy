import { Menu } from 'lucide-react-native';

/**
 * The one glyph and the one label for "open the workspace menu", so the
 * controls that offer it cannot drift apart: Home's and Explore's headers, and
 * the foot of the side rail and the sidebar. Sidebars: "Avoid hiding the
 * sidebar by default to ensure that it remains discoverable"; Gestures: "Use
 * shortcut gestures to supplement standard gestures, not replace them ...
 * people also need simple, familiar ways to navigate and perform actions, even
 * if it means an extra tap or two."
 *
 * A module of its own so the rail can name them without drawing in the drawer
 * the gesture layer holds (`workspace-side-menu-gesture-layer.tsx`).
 */
export const WorkspaceSideMenuGlyph = Menu;
export const WORKSPACE_SIDE_MENU_LABEL = 'Open menu';
