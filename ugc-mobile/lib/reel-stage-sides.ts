import { createContext, useContext } from 'react';

import type { SideInsets } from './app-shell-layout';
import { useSideInsets } from './side-insets-context';

/**
 * The side insets the reel's pane keeps its chrome clear of (W8 of the
 * foldables and tablets plan): the window's, less the right one where the
 * details panel stands beside the pane and takes it (`reelStageSides` in
 * `lib/reel-panel-layout.ts`). Set by the reel and by the window a post grows
 * in out of its tile, which know whether the panel is up; read by what both
 * draw over the pane: its Back and sound controls, the slide's chrome, its
 * plates and the details page.
 */
export const ReelStageSidesContext = createContext<SideInsets | null>(null);

/** The reel's pane's side insets; the window's where nothing has set them. */
export function useReelStageSides(): SideInsets {
  const stage = useContext(ReelStageSidesContext);
  const window = useSideInsets();
  return stage ?? window;
}
