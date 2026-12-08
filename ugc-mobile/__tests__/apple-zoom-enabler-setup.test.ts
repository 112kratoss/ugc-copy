import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');
const read = (relativePath: string) => readFileSync(join(projectRoot, relativePath), 'utf8');

/**
 * What `AppleZoomFollowsSourceParam` (components/apple-zoom.ios.tsx) relies on in Expo Router's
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

/**
 * `AppleZoomFollowsSourceParam` clears the screen's dismissal bounds after its one-commit change,
 * which puts them back only while the app sets none of its own. Expo Router's
 * `usePreventZoomTransitionDismissal` sets them; a screen that called it would have its bounds
 * cleared at the reel's first landing. Before using it, have the component put back what was there.
 */
describe('the screen\'s zoom dismissal bounds', () => {
  it('are set by no app code but the one-commit change', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const absolute = join(dir, entry);
        if (statSync(absolute).isDirectory()) walk(absolute);
        else if (/\.tsx?$/.test(entry)) files.push(absolute);
      }
    };
    for (const root of ['app', 'components', 'lib']) walk(join(projectRoot, root));
    const callers = files.filter((file) => {
      const source = readFileSync(file, 'utf8');
      return /usePreventZoomTransitionDismissal\s*\(/.test(source) || /import[^;]*usePreventZoomTransitionDismissal/.test(source);
    });
    expect(files.length).toBeGreaterThan(100);
    expect(callers).toEqual([]);
  });

  it('are changed by the reel, which draws the component that changes them', () => {
    expect(read('app/viewer.tsx')).toMatch(/\{zoomSurfaceId \? <AppleZoomFollowsSourceParam \/> : null\}/);
  });
});
