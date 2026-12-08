import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');
const read = (relativePath: string) => readFileSync(join(projectRoot, relativePath), 'utf8');

/**
 * What `useZoomFollowsSourceParam` (components/apple-zoom.ios.tsx) relies on in Expo Router's
 * native enabler. Expo Router 58 reads the identifier once, as it sets UIKit's zoom up, and sets it
 * up again only when the enabler moves into a window or its dismissal bounds change; Expo Router 55
 * read it as each close began. So the reel, after re-pointing the param, changes the bounds for one
 * commit. When this fails, Expo Router has changed how it sets the zoom up: check whether a close
 * still shrinks into the tile on a simulator, and drop the bounds change if the enabler now follows
 * the param by itself.
 */
describe('Expo Router\'s zoom enabler', () => {
  const swift = read('node_modules/expo-router/ios/LinkPreview/LinkZoomTransition.swift');
  const enabler = swift.slice(swift.indexOf('class LinkZoomTransitionEnabler'));
  const setup = enabler.slice(enabler.indexOf('private func setupZoomTransition()'));

  it('keeps the identifier it set the zoom up with', () => {
    expect(setup).toContain('let identifier = self.zoomTransitionSourceIdentifier');
    expect(setup).toContain('getSource(\n            identifier: identifier\n          )');
  });

  it('sets the zoom up again when its dismissal bounds change, and not for a new identifier', () => {
    expect(enabler).toMatch(/var dismissalBoundsRect: DismissalBoundsRect\? \{\s*didSet \{[\s\S]*?self\.setupZoomTransition\(\)/);
    expect(enabler).toMatch(/var zoomTransitionSourceIdentifier: String = ""\n/);
    const module = read('node_modules/expo-router/ios/LinkPreview/LinkPreviewNativeModule.swift');
    expect(module).toContain('view.zoomTransitionSourceIdentifier = identifier\n');
    expect(module).toContain('view.dismissalBoundsRect = rect\n');
  });
});
