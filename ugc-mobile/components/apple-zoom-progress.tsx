import type { ReactNode } from 'react';

import type { ReelTouches } from '@/lib/reel-touches';

/** Android's flight mounts the reel's top controls once it has landed (`useMediaZoomLanded`). */
export function AppleZoomTopControlsCue(_props: { onShownChange: (shown: boolean) => void }) { return null; }

/** Android's flight lands its own picture; no tile holds one for UIKit's zoom there. */
export function AppleZoomReturnLandingCue(_props: { surfaceId: string | null; itemId: string | null; touches: ReelTouches }) { return null; }

/** Android's flight fades the reel's ground itself (`useMediaZoomStage`'s `groundStyle`); UIKit's zoom opens no reel there. */
export function AppleZoomOpenGround({ children }: { children: ReactNode }) { return children; }
